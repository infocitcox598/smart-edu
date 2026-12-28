import test from 'node:test';
import assert from 'node:assert/strict';

import {
  filterReportRows,
  computeSubjectAnalysis,
  computeSectionSummary,
  computeSliceStats,
  buildTabulationCsv,
  buildSubjectAnalysisCsv,
  buildMeritReportCsv,
} from '../js/modules/reports/reports-service.js';

const EXAM_SUBJECTS = [
  { id: 'es_bn', subjectId: 'sub_bn', subjectName: 'Bangla', subjectCode: '101', fullMarks: 100, passMarks: 33, order: 1 },
  { id: 'es_ma', subjectId: 'sub_ma', subjectName: 'Math', subjectCode: '102', fullMarks: 100, passMarks: 33, order: 2 },
  { id: 'es_hf', subjectId: 'sub_hf', subjectName: 'Hifz', subjectCode: '103', fullMarks: 100, passMarks: 33, hifz: 'NO', order: 3 },
];

const ROWS = [
  {
    studentId: 's1',
    roll: '1',
    student: { id: 's1', roll: '1', sectionId: 'sec_a', studentCode: 'ST01', nameBn: 'আলিফ' },
    status: 'passed',
    totalMarks: 170,
    totalFull: 200,
    average: 85,
    gpa: 5.0,
    letterGrade: 'A+',
    meritRank: 1,
    meritDisplay: 1,
    meritEligible: true,
    subjects: [
      { examSubjectId: 'es_bn', subjectId: 'sub_bn', obtained: 80, grade: 'A+', passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es_ma', subjectId: 'sub_ma', obtained: 90, grade: 'A+', passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es_hf', subjectId: 'sub_hf', obtained: 20, grade: 'F', passed: false, status: 'present', excluded: true },
    ],
  },
  {
    studentId: 's2',
    roll: '2',
    student: { id: 's2', roll: '2', sectionId: 'sec_b', studentCode: 'ST02', nameBn: 'বশির' },
    status: 'failed',
    totalMarks: 90,
    totalFull: 200,
    average: 45,
    gpa: 0,
    letterGrade: 'F',
    meritRank: null,
    meritDisplay: '-',
    meritEligible: false,
    subjects: [
      { examSubjectId: 'es_bn', subjectId: 'sub_bn', obtained: 70, grade: 'A', passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es_ma', subjectId: 'sub_ma', obtained: 20, grade: 'F', passed: false, status: 'present', excluded: false },
      { examSubjectId: 'es_hf', subjectId: 'sub_hf', obtained: null, grade: '-', passed: false, status: 'absent', excluded: true },
    ],
  },
  {
    studentId: 's3',
    roll: '10',
    student: { id: 's3', roll: '10', sectionId: 'sec_a', studentCode: 'ST03', nameBn: 'করিম' },
    status: 'absent',
    totalMarks: 0,
    totalFull: 200,
    average: 0,
    gpa: 0,
    letterGrade: 'ABS',
    meritRank: null,
    meritDisplay: 'N/A',
    meritEligible: false,
    subjects: [
      { examSubjectId: 'es_bn', subjectId: 'sub_bn', obtained: null, grade: 'ABS', passed: false, status: 'absent', excluded: false },
      { examSubjectId: 'es_ma', subjectId: 'sub_ma', obtained: null, grade: 'ABS', passed: false, status: 'absent', excluded: false },
      { examSubjectId: 'es_hf', subjectId: 'sub_hf', obtained: null, grade: '-', passed: false, status: 'pending', excluded: true },
    ],
  },
];

test('filterReportRows slices by section while preserving cohort merit ranks', () => {
  const secA = filterReportRows(ROWS, { sectionId: 'sec_a' });
  assert.equal(secA.length, 2);
  assert.equal(secA[0].meritRank, 1);
  assert.equal(secA[1].status, 'absent');

  const all = filterReportRows(ROWS, {});
  assert.equal(all.length, 3);
});

test('computeSubjectAnalysis computes pass rates, averages, highest/lowest, A+, and Hifz exclusion', () => {
  const stats = computeSubjectAnalysis({ examSubjects: EXAM_SUBJECTS, rows: ROWS });
  assert.equal(stats.length, 3);

  const bn = stats[0];
  assert.equal(bn.appeared, 2);
  assert.equal(bn.passed, 2);
  assert.equal(bn.failed, 0);
  assert.equal(bn.absent, 1);
  assert.equal(bn.passRate, 66.67);
  assert.equal(bn.average, 75);
  assert.equal(bn.highest, 80);
  assert.equal(bn.lowest, 70);
  assert.equal(bn.aPlusCount, 1);
  assert.equal(bn.excluded, false);

  const ma = stats[1];
  assert.equal(ma.passed, 1);
  assert.equal(ma.failed, 1);
  assert.equal(ma.absent, 1);
  assert.equal(ma.passRate, 33.33);
  assert.equal(ma.highest, 90);
  assert.equal(ma.lowest, 20);

  const hf = stats[2];
  assert.equal(hf.excluded, true);
  assert.equal(hf.pending, 1);
  assert.equal(hf.absent, 1);
});

test('computeSectionSummary and computeSliceStats produce accurate breakdowns', () => {
  const sections = [
    { id: 'sec_a', nameBn: 'শাখা ক', nameEn: 'Section A' },
    { id: 'sec_b', nameBn: 'শাখা খ', nameEn: 'Section B' },
  ];
  const summary = computeSectionSummary({ rows: ROWS, sections, lang: 'en' });
  const a = summary.find((s) => s.sectionId === 'sec_a');
  const b = summary.find((s) => s.sectionId === 'sec_b');

  assert.equal(a.totalStudents, 2);
  assert.equal(a.passedCount, 1);
  assert.equal(a.absentCount, 1);
  assert.equal(a.passRate, 50);

  assert.equal(b.totalStudents, 1);
  assert.equal(b.failedCount, 1);
  assert.equal(b.passRate, 0);

  const slice = computeSliceStats(filterReportRows(ROWS, { sectionId: 'sec_a' }));
  assert.equal(slice.totalStudents, 2);
  assert.equal(slice.aPlusCount, 1);
  assert.equal(slice.highestTotal, 170);
});

test('buildTabulationCsv sorts by numeric roll, includes Hifz note, and toggles Merit Rank column', () => {
  const csvWithRank = buildTabulationCsv({ examSubjects: EXAM_SUBJECTS, rows: ROWS, meritRankEnabled: true });
  assert.ok(csvWithRank.startsWith('\uFEFF'));
  assert.ok(csvWithRank.includes('Hifz (Hifz Excl.)'));
  assert.ok(csvWithRank.includes('Merit Rank'));

  const lines = csvWithRank.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lines.length, 4); // header + 3 students
  assert.ok(lines[1].startsWith('1,'));
  assert.ok(lines[2].startsWith('2,'));
  assert.ok(lines[3].startsWith('10,'));

  const csvNoRank = buildTabulationCsv({ examSubjects: EXAM_SUBJECTS, rows: ROWS, meritRankEnabled: false });
  assert.equal(csvNoRank.includes('Merit Rank'), false);
});

test('buildSubjectAnalysisCsv and buildMeritReportCsv obey meritRankEnabled', () => {
  const subjectStats = computeSubjectAnalysis({ examSubjects: EXAM_SUBJECTS, rows: ROWS });
  const subCsv = buildSubjectAnalysisCsv(subjectStats);
  assert.ok(subCsv.startsWith('\uFEFF'));
  assert.ok(subCsv.includes('Pass Rate %'));
  assert.ok(subCsv.includes('Bangla,101,100,33,No'));
  assert.ok(subCsv.includes('Hifz,103,100,33,Yes'));

  const meritCsv = buildMeritReportCsv([ROWS[0]], { meritRankEnabled: true });
  assert.ok(meritCsv.includes('Merit Rank,Roll,Student ID'));

  const disabledCsv = buildMeritReportCsv([ROWS[0]], { meritRankEnabled: false });
  assert.equal(disabledCsv.includes('ST01'), false);
  assert.ok(disabledCsv.includes('disabled'));
});
