/**
 * Smart Edu — Reports & Tabulation Analytics Service
 * Pure, UI-independent functions built on top of results-service.js
 * so tabulation sheets, merit reports, subject analytics, and CSV exports
 * always match the exact cohort calculations and institution merit rules.
 */

import { roundToTwo } from '../results/merit-rank-engine.js';
import { compareStudentsByRoll } from '../marks/marks-service.js';

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows) {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

/**
 * Filters already-ranked rows by optional section while preserving full cohort merit ranks.
 */
export function filterReportRows(rows = [], { sectionId = '' } = {}) {
  if (!sectionId) return [...rows];
  return rows.filter((r) => r.student?.sectionId === sectionId);
}

/**
 * Computes subject-wise pass rate, averages, highest/lowest, A+, and grade breakdown.
 */
export function computeSubjectAnalysis({ examSubjects = [], rows = [] }) {
  const orderedSubjects = [...examSubjects].sort(
    (a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999),
  );

  return orderedSubjects.map((esub) => {
    const isHifzNo = String(esub.hifz ?? '').trim().toUpperCase() === 'NO';
    const fullMarks = Number(esub.fullMarks) > 0 ? Number(esub.fullMarks) : 100;
    const passMarks = Number.isFinite(Number(esub.passMarks)) ? Number(esub.passMarks) : 33;

    let appeared = 0;
    let passed = 0;
    let failed = 0;
    let absent = 0;
    let exempt = 0;
    let pending = 0;
    let aPlusCount = 0;
    let scoreSum = 0;
    let highest = null;
    let lowest = null;
    const gradeCounts = {};

    for (const row of rows) {
      const sr = row.subjects?.find(
        (s) => s.examSubjectId === esub.id || (esub.subjectId && s.subjectId === esub.subjectId),
      );
      if (!sr || sr.status === 'pending') {
        pending += 1;
        continue;
      }
      if (sr.status === 'exempt') {
        exempt += 1;
        continue;
      }
      if (sr.status === 'absent') {
        absent += 1;
        continue;
      }

      appeared += 1;
      const score = Number(sr.obtained);
      if (Number.isFinite(score)) {
        scoreSum += score;
        if (highest === null || score > highest) highest = score;
        if (lowest === null || score < lowest) lowest = score;
      }

      if (sr.grade && sr.grade !== '-') {
        gradeCounts[sr.grade] = (gradeCounts[sr.grade] || 0) + 1;
      }
      if (sr.grade === 'A+') aPlusCount += 1;

      if (sr.passed) {
        passed += 1;
      } else {
        failed += 1;
      }
    }

    const totalForPassRate = appeared + absent;
    const passRate = totalForPassRate > 0 ? roundToTwo((passed / totalForPassRate) * 100) : 0;
    const average = appeared > 0 ? roundToTwo(scoreSum / appeared) : null;
    const averagePercent = average !== null && fullMarks > 0 ? roundToTwo((average / fullMarks) * 100) : null;

    return {
      examSubjectId: esub.id,
      subjectId: esub.subjectId || esub.id,
      name: esub.subjectName || '',
      code: esub.subjectCode || '',
      fullMarks,
      passMarks,
      excluded: isHifzNo,
      appeared,
      passed,
      failed,
      absent,
      exempt,
      pending,
      aPlusCount,
      passRate,
      average,
      averagePercent,
      highest: highest !== null ? roundToTwo(highest) : null,
      lowest: lowest !== null ? roundToTwo(lowest) : null,
      gradeCounts,
    };
  });
}

/**
 * Computes section-wise executive performance summary across the report cohort.
 */
export function computeSectionSummary({ rows = [], sections = [], lang = 'bn' }) {
  const sectionMap = new Map(sections.map((s) => [s.id, s]));
  const buckets = new Map();

  for (const row of rows) {
    const secId = row.student?.sectionId || '__none__';
    let bucket = buckets.get(secId);
    if (!bucket) {
      const meta = sectionMap.get(secId);
      bucket = {
        sectionId: secId === '__none__' ? '' : secId,
        name: meta
          ? (lang === 'bn' ? (meta.nameBn || meta.name || meta.nameEn) : (meta.nameEn || meta.name || meta.nameBn))
          : (lang === 'bn' ? 'অনির্ধারিত শাখা' : 'Unassigned'),
        totalStudents: 0,
        gradedTotal: 0,
        passedCount: 0,
        failedCount: 0,
        absentCount: 0,
        incompleteCount: 0,
        aPlusCount: 0,
        highestTotal: 0,
        avgSum: 0,
        avgCount: 0,
      };
      buckets.set(secId, bucket);
    }

    bucket.totalStudents += 1;
    if (row.status === 'passed') {
      bucket.gradedTotal += 1;
      bucket.passedCount += 1;
      if (row.letterGrade === 'A+') bucket.aPlusCount += 1;
    } else if (row.status === 'failed') {
      bucket.gradedTotal += 1;
      bucket.failedCount += 1;
    } else if (row.status === 'absent') {
      bucket.gradedTotal += 1;
      bucket.absentCount += 1;
    } else {
      bucket.incompleteCount += 1;
    }

    if (row.totalMarks !== null && row.totalMarks > bucket.highestTotal) {
      bucket.highestTotal = row.totalMarks;
    }
    if (row.average !== null && row.status !== 'incomplete') {
      bucket.avgSum += row.average;
      bucket.avgCount += 1;
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      ...b,
      passRate: b.gradedTotal > 0 ? roundToTwo((b.passedCount / b.gradedTotal) * 100) : 0,
      averagePercent: b.avgCount > 0 ? roundToTwo(b.avgSum / b.avgCount) : 0,
      highestTotal: roundToTwo(b.highestTotal),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/**
 * Builds Excel-safe UTF-8 BOM CSV for the full Tabulation Sheet.
 * Includes the Merit Rank column ONLY when meritRankEnabled is true.
 */
export function buildTabulationCsv({ examSubjects = [], rows = [], meritRankEnabled = true }) {
  const orderedSubjects = [...examSubjects].sort(
    (a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999),
  );

  const header = ['Roll', 'Student ID', 'Name'];
  for (const esub of orderedSubjects) {
    const label = esub.subjectName || esub.subjectCode || 'Subject';
    const suffix = String(esub.hifz ?? '').trim().toUpperCase() === 'NO' ? ' (Hifz Excl.)' : '';
    header.push(`${label}${suffix}`);
    header.push(`${label} Grade`);
  }
  header.push('Total Marks', 'Full Marks', 'Average %', 'GPA', 'Grade', 'Status');
  if (meritRankEnabled !== false) header.push('Merit Rank');

  const sortedRows = [...rows].sort((a, b) => compareStudentsByRoll(a.student, b.student));
  const body = sortedRows.map((r) => {
    const line = [
      r.roll || '',
      r.student?.studentCode || '',
      r.student?.nameBn || r.student?.name || r.student?.nameEn || '',
    ];

    for (const esub of orderedSubjects) {
      const sr = r.subjects?.find(
        (s) => s.examSubjectId === esub.id || (esub.subjectId && s.subjectId === esub.subjectId),
      );
      if (!sr || sr.status === 'pending') {
        line.push('', '-');
      } else if (sr.status === 'absent') {
        line.push('ABS', 'ABS');
      } else if (sr.status === 'exempt') {
        line.push('EX', 'EX');
      } else {
        line.push(sr.obtained !== null ? sr.obtained : '', sr.grade || '-');
      }
    }

    line.push(
      r.totalMarks !== null ? r.totalMarks : '',
      r.totalFull || '',
      r.average !== null ? r.average : '',
      r.gpa !== null ? Number(r.gpa).toFixed(2) : '',
      r.letterGrade || '-',
      r.status,
    );
    if (meritRankEnabled !== false) {
      line.push(r.meritDisplay === null ? '' : String(r.meritDisplay));
    }
    return line;
  });

  return toCsv([header, ...body]);
}

/**
 * Builds Excel-safe UTF-8 BOM CSV for Subject-Wise Performance Analysis.
 */
export function buildSubjectAnalysisCsv(subjectStats = []) {
  const header = [
    'Subject',
    'Code',
    'Full Marks',
    'Pass Marks',
    'Hifz Excluded',
    'Appeared',
    'Passed',
    'Failed',
    'Absent',
    'Pass Rate %',
    'Average Marks',
    'Highest',
    'Lowest',
    'A+ Count',
  ];

  const body = subjectStats.map((s) => [
    s.name,
    s.code,
    s.fullMarks,
    s.passMarks,
    s.excluded ? 'Yes' : 'No',
    s.appeared,
    s.passed,
    s.failed,
    s.absent,
    s.passRate,
    s.average !== null ? s.average : '',
    s.highest !== null ? s.highest : '',
    s.lowest !== null ? s.lowest : '',
    s.aPlusCount,
  ]);

  return toCsv([header, ...body]);
}

/**
 * Builds Excel-safe UTF-8 BOM CSV for the Merit List Report.
 * Returns empty string with header only if meritRankEnabled is false (caller guards UI).
 */
export function buildMeritReportCsv(meritList = [], { meritRankEnabled = true } = {}) {
  if (meritRankEnabled === false) {
    return toCsv([['Merit ranking is disabled for this institution']]);
  }
  const header = ['Merit Rank', 'Roll', 'Student ID', 'Name', 'Total Marks', 'Full Marks', 'Average %', 'GPA', 'Grade'];
  const body = meritList.map((r) => [
    r.meritRank ?? '',
    r.roll || '',
    r.student?.studentCode || '',
    r.student?.nameBn || r.student?.name || r.student?.nameEn || '',
    r.totalMarks !== null ? r.totalMarks : '',
    r.totalFull || '',
    r.average !== null ? r.average : '',
    r.gpa !== null ? Number(r.gpa).toFixed(2) : '',
    r.letterGrade || '-',
  ]);
  return toCsv([header, ...body]);
}

/**
 * Computes summary statistics strictly over a filtered slice of rows (used for section summary view).
 */
export function computeSliceStats(rows = []) {
  let passedCount = 0;
  let failedCount = 0;
  let absentCount = 0;
  let incompleteCount = 0;
  let aPlusCount = 0;
  let highestTotal = 0;
  let highestGpa = 0;
  let avgSum = 0;
  let avgCount = 0;
  const gradeCounts = {};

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
  return {
    totalStudents: rows.length,
    gradedTotal,
    passedCount,
    failedCount,
    absentCount,
    incompleteCount,
    passRate: gradedTotal > 0 ? roundToTwo((passedCount / gradedTotal) * 100) : 0,
    aPlusCount,
    highestTotal: roundToTwo(highestTotal),
    highestGpa: roundToTwo(highestGpa),
    averagePercent: avgCount > 0 ? roundToTwo(avgSum / avgCount) : 0,
    gradeCounts,
  };
}
