/**
 * Smart Edu — Results Processing & Merit List Service
 * Reuses the single common merit-rank-engine.js and grading-service.js
 * so Result Sheet, Merit List, Roll Search, Marksheet, Print, and CSV
 * always share identical calculations and institution merit rules.
 */

import { db } from '../../core/database.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { STANDARD_GRADING_ID, loadGradingSystems, resolveGradeFromPercentage } from '../grading/grading-service.js';
import { evaluateMarkEntry, compareStudentsByRoll } from '../marks/marks-service.js';
import {
  getEffectiveMeritConfig,
  computeMeritRanks,
  formatMeritRankDisplay,
  roundToTwo,
  normalizeDigits,
} from './merit-rank-engine.js';

function makeErr(code, messageBn, messageEn) {
  const err = new Error(messageBn);
  err.code = code;
  err.messageBn = messageBn;
  err.messageEn = messageEn;
  return err;
}

/**
 * Resolves overall letter grade from GPA using the grading system scale.
 */
export function resolveLetterGradeFromGpa(gpa, passed, gradingSystem = null) {
  if (!passed) return 'F';
  const numGpa = Number(gpa);
  if (!Number.isFinite(numGpa)) return '-';
  const scale = Array.isArray(gradingSystem?.scale) && gradingSystem.scale.length > 0
    ? gradingSystem.scale
    : null;
  if (!scale) return numGpa >= 5 ? 'A+' : 'D';
  const sorted = [...scale].sort((a, b) => Number(b.gp) - Number(a.gp));
  const found = sorted.find((row) => numGpa >= Number(row.gp) - 0.0001 && String(row.grade || '').toUpperCase() !== 'F');
  return found ? found.grade : 'F';
}

/**
 * Pure core result calculation function for one exam cohort.
 * Uses ALL students in the exam scope for merit ranking so roll-search
 * always displays true cohort rank.
 */
export function computeExamResults({
  exam,
  examSubjects = [],
  students = [],
  marks = [],
  gradingSystem = null,
  institution = null,
}) {
  const meritConfig = getEffectiveMeritConfig(institution);
  const maxGpa = Number(gradingSystem?.maxGpa) > 0 ? Number(gradingSystem.maxGpa) : 5.0;

  // Fast mark lookup: studentId -> Map<examSubjectId|subjectId, markRecord>
  const marksByStudent = new Map();
  for (const m of marks) {
    if (exam && m.examId !== exam.id) continue;
    let stuMap = marksByStudent.get(m.studentId);
    if (!stuMap) {
      stuMap = new Map();
      marksByStudent.set(m.studentId, stuMap);
    }
    if (m.examSubjectId) stuMap.set(`es:${m.examSubjectId}`, m);
    if (m.subjectId) stuMap.set(`sub:${m.subjectId}`, m);
  }

  const orderedSubjects = [...examSubjects].sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));

  const studentDrafts = students.map((student) => {
    const stuMarks = marksByStudent.get(student.id) || new Map();
    const subjectResults = [];

    let totalObtained = 0;
    let totalFull = 0;
    let gpSum = 0;
    let countedSubjects = 0;
    let anyFailed = false;
    let anyEntered = false;
    let allAbsent = true;
    let countedPresentOrAbsent = 0;

    for (const esub of orderedSubjects) {
      const rec = stuMarks.get(`es:${esub.id}`) || (esub.subjectId ? stuMarks.get(`sub:${esub.subjectId}`) : null) || null;
      const isHifzNo = String(esub.hifz ?? '').trim().toUpperCase() === 'NO';
      const fullMarks = Number(esub.fullMarks) > 0 ? Number(esub.fullMarks) : 100;

      const ev = rec
        ? evaluateMarkEntry({
            status: rec.status || 'present',
            written: rec.written,
            mcq: rec.mcq,
            practical: rec.practical,
            directTotal: rec.total,
            examSubject: esub,
            gradingSystem,
          })
        : {
            status: 'present',
            isEmpty: true,
            valid: true,
            written: null,
            mcq: null,
            practical: null,
            total: null,
            percentage: null,
            grade: '-',
            gp: null,
            passed: false,
          };

      subjectResults.push({
        examSubjectId: esub.id,
        subjectId: esub.subjectId || esub.id,
        name: esub.subjectName || '',
        code: esub.subjectCode || '',
        hifz: esub.hifz || '',
        excluded: isHifzNo,
        fullMarks,
        passMarks: Number.isFinite(Number(esub.passMarks)) ? Number(esub.passMarks) : 33,
        written: ev.written,
        mcq: ev.mcq,
        practical: ev.practical,
        obtained: ev.total,
        percentage: ev.percentage,
        grade: ev.grade,
        gp: ev.gp,
        status: ev.isEmpty ? 'pending' : ev.status,
        passed: ev.passed,
      });

      if (isHifzNo) continue;
      if (ev.isEmpty || ev.status === 'exempt') continue;

      anyEntered = true;
      countedPresentOrAbsent += 1;
      totalFull += fullMarks;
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

    let status = 'incomplete';
    let average = 0;
    let gpa = 0;
    let letterGrade = '-';

    if (anyEntered && countedSubjects > 0) {
      totalObtained = roundToTwo(totalObtained);
      totalFull = roundToTwo(totalFull);
      average = totalFull > 0 ? roundToTwo((totalObtained / totalFull) * 100) : 0;

      if (allAbsent && countedPresentOrAbsent > 0) {
        status = 'absent';
        gpa = 0;
        letterGrade = 'ABS';
      } else if (anyFailed) {
        status = 'failed';
        gpa = 0;
        letterGrade = 'F';
      } else {
        status = 'passed';
        gpa = Math.min(maxGpa, roundToTwo(gpSum / countedSubjects));
        letterGrade = resolveLetterGradeFromGpa(gpa, true, gradingSystem);
      }
    }

    return {
      student,
      studentId: student.id,
      roll: student.roll || '',
      subjectResults,
      countedSubjects,
      totalMarks: anyEntered ? totalObtained : null,
      totalFull: anyEntered ? totalFull : 0,
      average: anyEntered ? average : null,
      gpa: anyEntered ? gpa : null,
      letterGrade,
      status,
      // Engine payload for common merit-rank-engine.js
      engineRow: {
        studentId: student.id,
        roll: student.roll,
        status: status === 'incomplete' ? 'pending' : status,
        isAbsent: status === 'absent',
        isValid: status !== 'incomplete',
        totalMarks: anyEntered ? totalObtained : null,
        average: anyEntered ? average : null,
        gpa: anyEntered ? gpa : null,
        subjects: subjectResults.map((sr) => ({
          name: sr.name,
          obtained: sr.status === 'absent' || sr.status === 'pending' ? null : sr.obtained,
          fullMarks: sr.fullMarks,
          gp: sr.gp,
          grade: sr.grade,
          status: sr.status,
          hifz: sr.hifz,
        })),
      },
    };
  });

  // Run the single authoritative merit ranking engine across the full cohort
  const rankResults = computeMeritRanks(
    studentDrafts.map((d) => d.engineRow),
    meritConfig.basis,
    meritConfig.tiebreaks,
    meritConfig.tieMode,
  );
  const rankById = new Map(rankResults.map((r) => [r.studentId, r]));

  const rows = studentDrafts.map((d) => {
    const rankEntry = rankById.get(d.studentId) || null;
    const meritDisplay = formatMeritRankDisplay(rankEntry, meritConfig.meritRankEnabled);
    return {
      student: d.student,
      studentId: d.studentId,
      roll: d.roll,
      subjects: d.subjectResults,
      countedSubjects: d.countedSubjects,
      totalMarks: d.totalMarks,
      totalFull: d.totalFull,
      average: d.average,
      gpa: d.gpa,
      letterGrade: d.letterGrade,
      status: d.status,
      meritRank: rankEntry?.eligible ? rankEntry.meritRank : null,
      meritEligible: Boolean(rankEntry?.eligible),
      meritDisplay,
    };
  });

  // Compute summary stats & grade distribution
  const gradeCounts = {};
  let passedCount = 0;
  let failedCount = 0;
  let absentCount = 0;
  let incompleteCount = 0;
  let aPlusCount = 0;
  let highestTotal = 0;
  let highestGpa = 0;
  let avgSum = 0;
  let avgCount = 0;

  for (const r of rows) {
    if (r.status === 'passed') {
      passedCount += 1;
      if (r.letterGrade === 'A+') aPlusCount += 1;
      gradeCounts[r.letterGrade] = (gradeCounts[r.letterGrade] || 0) + 1;
    } else if (r.status === 'failed') {
      failedCount += 1;
      gradeCounts.F = (gradeCounts.F || 0) + 1;
    } else if (r.status === 'absent') {
      absentCount += 1;
    } else {
      incompleteCount += 1;
    }

    if (r.totalMarks !== null && r.totalMarks > highestTotal) highestTotal = r.totalMarks;
    if (r.gpa !== null && r.gpa > highestGpa) highestGpa = r.gpa;
    if (r.average !== null && r.status !== 'incomplete') {
      avgSum += r.average;
      avgCount += 1;
    }
  }

  const gradedTotal = passedCount + failedCount + absentCount;
  const passRate = gradedTotal > 0 ? roundToTwo((passedCount / gradedTotal) * 100) : 0;
  const averagePercent = avgCount > 0 ? roundToTwo(avgSum / avgCount) : 0;

  // Fallback grade check if user creates custom grading system without A+
  const stats = {
    totalStudents: rows.length,
    gradedTotal,
    passedCount,
    failedCount,
    absentCount,
    incompleteCount,
    passRate,
    aPlusCount,
    highestTotal: roundToTwo(highestTotal),
    highestGpa: roundToTwo(highestGpa),
    averagePercent,
    gradeCounts,
  };

  // Check if exam has any grading scale preview available via helper
  const defaultPassCheck = resolveGradeFromPercentage(80, gradingSystem);
  stats.topGradeLabel = defaultPassCheck.grade;

  return {
    rows,
    meritConfig,
    stats,
    meritList: rows
      .filter((r) => r.meritEligible && r.meritRank !== null)
      .sort((a, b) => a.meritRank - b.meritRank || compareStudentsByRoll(a.student, b.student)),
  };
}

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports processed results as Excel-safe UTF-8 BOM CSV.
 * Includes Merit Rank column ONLY when meritRankEnabled is true.
 */
export function buildResultsCsv(rows, { meritRankEnabled = true } = {}) {
  const header = ['Roll', 'Student ID', 'Name'];
  if (meritRankEnabled !== false) header.push('Merit Rank');
  header.push('Total Marks', 'Full Marks', 'Average %', 'GPA', 'Grade', 'Status');

  const body = rows.map((r) => {
    const line = [
      r.roll || '',
      r.student?.studentCode || '',
      r.student?.nameBn || r.student?.name || r.student?.nameEn || '',
    ];
    if (meritRankEnabled !== false) {
      line.push(r.meritDisplay === null ? '' : String(r.meritDisplay));
    }
    line.push(
      r.totalMarks !== null ? r.totalMarks : '',
      r.totalFull || '',
      r.average !== null ? r.average : '',
      r.gpa !== null ? Number(r.gpa).toFixed(2) : '',
      r.letterGrade || '-',
      r.status,
    );
    return line;
  });

  return `\uFEFF${[header, ...body].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

/**
 * Matches a roll query accurately using normalized Bengali/English digits.
 */
export function findResultByRoll(rows, rollQuery) {
  const clean = normalizeDigits(rollQuery ?? '').trim();
  if (!clean) return null;
  const num = Number(clean);
  return rows.find((r) => {
    const rClean = normalizeDigits(r.roll ?? '').trim();
    if (rClean === clean) return true;
    if (Number.isFinite(num) && rClean !== '' && Number(rClean) === num) return true;
    return false;
  }) || null;
}

/**
 * Groups result rows by classId (preserving configured class order) and sorts each
 * class group by numeric roll for printable A4 portrait class-wise result sheets.
 */
export function groupResultsByClassForSheet(rows = [], classes = [], lang = 'bn') {
  const classIndexMap = new Map();
  const classObjMap = new Map();
  classes.forEach((c, idx) => {
    classIndexMap.set(c.id, Number.isFinite(Number(c.order)) ? Number(c.order) : idx);
    classObjMap.set(c.id, c);
  });

  const bucket = new Map();
  for (const row of rows) {
    const classId = row?.student?.classId || '';
    if (!bucket.has(classId)) bucket.set(classId, []);
    bucket.get(classId).push(row);
  }

  const groups = [];
  for (const [classId, groupRows] of bucket.entries()) {
    const cls = classObjMap.get(classId) || null;
    const className = cls
      ? (lang === 'bn' ? (cls.nameBn || cls.name || cls.nameEn || '—') : (cls.nameEn || cls.name || cls.nameBn || '—'))
      : (lang === 'bn' ? 'সকল শ্রেণি' : 'All Classes');
    const sortedRows = [...groupRows].sort((a, b) =>
      compareStudentsByRoll(a.student || { roll: a.roll }, b.student || { roll: b.roll }),
    );
    groups.push({
      classId,
      className,
      order: classIndexMap.has(classId) ? classIndexMap.get(classId) : 99999,
      rows: sortedRows,
    });
  }

  groups.sort((a, b) => a.order - b.order || String(a.className).localeCompare(String(b.className), 'bn'));
  return groups;
}

/* ==========================================
   INDEXEDDB WORKSPACE & PERSISTENCE
   ========================================== */

export async function loadResultsWorkspace() {
  const [exams, examSubjects, academicYears, classes, sections, groups, students, marks, results, meritLists, gradingSystems] = await Promise.all([
    db.getAll('exams'),
    db.getAll('examSubjects'),
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('sections'),
    db.getAll('groups'),
    db.getAll('students'),
    db.getAll('marks'),
    db.getAll('results'),
    db.getAll('meritLists'),
    loadGradingSystems(),
  ]);

  const sortedExams = [...exams].sort((a, b) =>
    String(b.startDate || b.updatedAt || b.createdAt || '').localeCompare(
      String(a.startDate || a.updatedAt || a.createdAt || ''),
    ),
  );
  const sortedStudents = [...students].sort(compareStudentsByRoll);
  const sortedYears = [...academicYears].sort((a, b) => {
    if (Boolean(a.isCurrent) !== Boolean(b.isCurrent)) return a.isCurrent ? -1 : 1;
    return String(b.name || '').localeCompare(String(a.name || ''), 'en');
  });
  const sortedClasses = [...classes].sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));

  return {
    exams: sortedExams,
    examSubjects,
    academicYears: sortedYears,
    classes: sortedClasses,
    sections,
    groups,
    students: sortedStudents,
    marks,
    results,
    meritLists,
    gradingSystems,
  };
}

/**
 * Publishes/updates processed results into SmartEduDB.results and SmartEduDB.meritLists
 * inside one atomic transaction without leaving stale records behind for that exam.
 */
export async function publishExamResults({ exam, computed }) {
  if (!exam) {
    throw makeErr('REQUIRED', 'প্রথমে একটি পরীক্ষা নির্বাচন করুন।', 'Select an exam first.');
  }
  const now = new Date().toISOString();
  const [existingResults, existingMerits] = await Promise.all([
    db.getAll('results'),
    db.getAll('meritLists'),
  ]);

  const staleResIds = existingResults.filter((r) => r.examId === exam.id).map((r) => r.id);
  const staleMeritIds = existingMerits.filter((m) => m.examId === exam.id).map((m) => m.id);

  const newResults = computed.rows
    .filter((r) => r.status !== 'incomplete')
    .map((r) => ({
      id: `res_${exam.id}_${r.studentId}`,
      examId: exam.id,
      studentId: r.studentId,
      roll: r.roll,
      studentName: r.student?.nameBn || r.student?.name || r.student?.nameEn || '',
      classId: r.student?.classId || exam.classId || '',
      sectionId: r.student?.sectionId || '',
      groupId: r.student?.groupId || exam.groupId || '',
      academicYearId: exam.academicYearId || r.student?.academicYearId || '',
      gradingSystemId: exam.gradingSystemId || STANDARD_GRADING_ID,
      totalMarks: r.totalMarks,
      totalFull: r.totalFull,
      average: r.average,
      gpa: r.gpa,
      letterGrade: r.letterGrade,
      status: r.status,
      meritRank: r.meritRank,
      subjects: r.subjects,
      publishedAt: now,
      updatedAt: now,
    }));

  const newMerits = computed.meritList.map((r) => ({
    id: `mrl_${exam.id}_${r.studentId}`,
    examId: exam.id,
    studentId: r.studentId,
    classId: r.student?.classId || exam.classId || '',
    sectionId: r.student?.sectionId || '',
    position: r.meritRank,
    roll: r.roll,
    studentName: r.student?.nameBn || r.student?.name || r.student?.nameEn || '',
    totalMarks: r.totalMarks,
    average: r.average,
    gpa: r.gpa,
    letterGrade: r.letterGrade,
    publishedAt: now,
  }));

  await db.runTransaction(['results', 'meritLists'], 'readwrite', async (tx) => {
    const resStore = tx.objectStore('results');
    const merStore = tx.objectStore('meritLists');
    for (const id of staleResIds) resStore.delete(id);
    for (const id of staleMeritIds) merStore.delete(id);
    for (const rec of newResults) resStore.put(rec);
    for (const rec of newMerits) merStore.put(rec);
  });

  await logActivity(
    ACTIVITY_TYPES.RESULTS_UPDATED,
    `Published ${newResults.length} result(s) for "${exam.nameEn || exam.nameBn}".`,
    { entity: 'result', examId: exam.id, published: newResults.length, meritCount: newMerits.length },
  );

  return { published: newResults.length, meritCount: newMerits.length, publishedAt: now };
}
