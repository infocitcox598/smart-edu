import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveLetterGradeFromGpa,
  computeExamResults,
  buildResultsCsv,
  findResultByRoll,
  groupResultsByClassForSheet,
} from '../js/modules/results/results-service.js';

const STD_SYSTEM = {
  id: 'std-gpa-5',
  maxGpa: 5.0,
  scale: [
    { grade: 'A+', min: 80, max: 100, gp: 5.0 },
    { grade: 'A', min: 70, max: 79, gp: 4.0 },
    { grade: 'A-', min: 60, max: 69, gp: 3.5 },
    { grade: 'B', min: 50, max: 59, gp: 3.0 },
    { grade: 'C', min: 40, max: 49, gp: 2.0 },
    { grade: 'D', min: 33, max: 39, gp: 1.0 },
    { grade: 'F', min: 0, max: 32, gp: 0.0 },
  ],
};

const BASE_EXAM = {
  id: 'exam_1',
  nameBn: 'বার্ষিক পরীক্ষা',
  nameEn: 'Annual Exam',
  academicYearId: 'yr_2025',
  classId: 'cls_5',
  gradingSystemId: 'std-gpa-5',
};

const BASE_SUBJECTS = [
  { id: 'es_bangla', subjectId: 'sub_bangla', subjectName: 'Bangla', fullMarks: 100, passMarks: 33, order: 1 },
  { id: 'es_math', subjectId: 'sub_math', subjectName: 'Math', fullMarks: 100, passMarks: 33, order: 2 },
];

const BASE_STUDENTS = [
  { id: 'stu_1', roll: '1', nameBn: 'আলিফ', classId: 'cls_5' },
  { id: 'stu_2', roll: '2', nameBn: 'বশির', classId: 'cls_5' },
  { id: 'stu_3', roll: '3', nameBn: 'করিম', classId: 'cls_5' },
  { id: 'stu_4', roll: '4', nameBn: 'দাউদ', classId: 'cls_5' },
  { id: 'stu_5', roll: '5', nameBn: 'ইমন', classId: 'cls_5' },
];

test('resolveLetterGradeFromGpa handles passed, failed, missing, and custom scales', () => {
  assert.equal(resolveLetterGradeFromGpa(5.0, true, STD_SYSTEM), 'A+');
  assert.equal(resolveLetterGradeFromGpa(4.25, true, STD_SYSTEM), 'A');
  assert.equal(resolveLetterGradeFromGpa(3.5, true, STD_SYSTEM), 'A-');
  assert.equal(resolveLetterGradeFromGpa(2.1, true, STD_SYSTEM), 'C');
  assert.equal(resolveLetterGradeFromGpa(5.0, false, STD_SYSTEM), 'F');
  assert.equal(resolveLetterGradeFromGpa(NaN, true, STD_SYSTEM), '-');

  const customScale = {
    scale: [
      { grade: 'Distinction', min: 85, max: 100, gp: 4.0 },
      { grade: 'Merit', min: 65, max: 84, gp: 3.0 },
      { grade: 'Pass', min: 40, max: 64, gp: 2.0 },
      { grade: 'F', min: 0, max: 39, gp: 0.0 },
    ],
  };
  assert.equal(resolveLetterGradeFromGpa(3.5, true, customScale), 'Merit');
  assert.equal(resolveLetterGradeFromGpa(4.0, true, customScale), 'Distinction');
});

test('computeExamResults evaluates passed, failed, absent, and incomplete students with stats', () => {
  const marks = [
    // stu_1: 85 + 90 = 175 (GPA 5.00, A+)
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_bangla', status: 'present', total: 85 },
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_math', status: 'present', total: 90 },
    // stu_2: 70 + 75 = 145 (GPA 4.00, A)
    { examId: 'exam_1', studentId: 'stu_2', examSubjectId: 'es_bangla', status: 'present', total: 70 },
    { examId: 'exam_1', studentId: 'stu_2', examSubjectId: 'es_math', status: 'present', total: 75 },
    // stu_3: 80 + 20 = 100 (Failed)
    { examId: 'exam_1', studentId: 'stu_3', examSubjectId: 'es_bangla', status: 'present', total: 80 },
    { examId: 'exam_1', studentId: 'stu_3', examSubjectId: 'es_math', status: 'present', total: 20 },
    // stu_4: Absent in both
    { examId: 'exam_1', studentId: 'stu_4', examSubjectId: 'es_bangla', status: 'absent' },
    { examId: 'exam_1', studentId: 'stu_4', examSubjectId: 'es_math', status: 'absent' },
    // stu_5: no marks entered (incomplete)
  ];

  const out = computeExamResults({
    exam: BASE_EXAM,
    examSubjects: BASE_SUBJECTS,
    students: BASE_STUDENTS,
    marks,
    gradingSystem: STD_SYSTEM,
    institution: {},
  });

  const byId = new Map(out.rows.map((r) => [r.studentId, r]));
  assert.equal(byId.get('stu_1').status, 'passed');
  assert.equal(byId.get('stu_1').totalMarks, 175);
  assert.equal(byId.get('stu_1').gpa, 5);
  assert.equal(byId.get('stu_1').letterGrade, 'A+');
  assert.equal(byId.get('stu_1').meritRank, 1);

  assert.equal(byId.get('stu_2').status, 'passed');
  assert.equal(byId.get('stu_2').meritRank, 2);

  assert.equal(byId.get('stu_3').status, 'failed');
  assert.equal(byId.get('stu_3').gpa, 0);
  assert.equal(byId.get('stu_3').letterGrade, 'F');
  assert.equal(byId.get('stu_3').meritRank, null);
  assert.equal(byId.get('stu_3').meritDisplay, '-');

  assert.equal(byId.get('stu_4').status, 'absent');
  assert.equal(byId.get('stu_4').letterGrade, 'ABS');
  assert.equal(byId.get('stu_4').meritRank, null);

  assert.equal(byId.get('stu_5').status, 'incomplete');
  assert.equal(byId.get('stu_5').meritRank, null);

  assert.equal(out.stats.totalStudents, 5);
  assert.equal(out.stats.gradedTotal, 4);
  assert.equal(out.stats.passedCount, 2);
  assert.equal(out.stats.failedCount, 1);
  assert.equal(out.stats.absentCount, 1);
  assert.equal(out.stats.incompleteCount, 1);
  assert.equal(out.stats.passRate, 50);
  assert.equal(out.stats.aPlusCount, 1);
  assert.equal(out.stats.highestTotal, 175);
  assert.deepEqual(out.meritList.map((r) => r.studentId), ['stu_1', 'stu_2']);
});

test('Hifz "NO" subject is excluded from totals, GPA, and merit rank while retained in subjects list', () => {
  const subjects = [
    ...BASE_SUBJECTS,
    { id: 'es_hifz', subjectId: 'sub_hifz', subjectName: 'Hifz', fullMarks: 100, passMarks: 33, hifz: 'NO', order: 3 },
  ];
  const marks = [
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_bangla', status: 'present', total: 80 },
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_math', status: 'present', total: 80 },
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_hifz', status: 'present', total: 10 }, // low score should NOT fail or alter totals
  ];

  const out = computeExamResults({
    exam: BASE_EXAM,
    examSubjects: subjects,
    students: [BASE_STUDENTS[0]],
    marks,
    gradingSystem: STD_SYSTEM,
    institution: {},
  });

  const row = out.rows[0];
  assert.equal(row.status, 'passed');
  assert.equal(row.countedSubjects, 2);
  assert.equal(row.totalMarks, 160);
  assert.equal(row.totalFull, 200);
  assert.equal(row.average, 80);
  assert.equal(row.gpa, 5);
  assert.equal(row.meritRank, 1);
  assert.equal(row.subjects.length, 3);
  const hifzItem = row.subjects.find((s) => s.examSubjectId === 'es_hifz');
  assert.equal(hifzItem.excluded, true);
});

test('meritRankEnabled: false hides meritDisplay and omits Merit Rank column from CSV', () => {
  const marks = [
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_bangla', status: 'present', total: 85 },
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_math', status: 'present', total: 90 },
  ];

  const out = computeExamResults({
    exam: BASE_EXAM,
    examSubjects: BASE_SUBJECTS,
    students: [BASE_STUDENTS[0]],
    marks,
    gradingSystem: STD_SYSTEM,
    institution: { meritRankEnabled: false },
  });

  assert.equal(out.meritConfig.meritRankEnabled, false);
  assert.equal(out.rows[0].meritDisplay, null);

  const csvHidden = buildResultsCsv(out.rows, { meritRankEnabled: false });
  assert.ok(csvHidden.startsWith('\uFEFF'), 'CSV should include UTF-8 BOM');
  assert.equal(csvHidden.includes('Merit Rank'), false);

  const csvShown = buildResultsCsv(out.rows, { meritRankEnabled: true });
  assert.equal(csvShown.includes('Merit Rank'), true);
});

test('custom merit rules apply basis, subject tiebreak priority, and tieMode same', () => {
  const marks = [
    // stu_1: Bangla 70, Math 90 -> Total 160, GPA 4.50
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_bangla', status: 'present', total: 70 },
    { examId: 'exam_1', studentId: 'stu_1', examSubjectId: 'es_math', status: 'present', total: 90 },
    // stu_2: Bangla 80, Math 80 -> Total 160, GPA 5.00
    { examId: 'exam_1', studentId: 'stu_2', examSubjectId: 'es_bangla', status: 'present', total: 80 },
    { examId: 'exam_1', studentId: 'stu_2', examSubjectId: 'es_math', status: 'present', total: 80 },
    // stu_3: Bangla 70, Math 90 -> Total 160, GPA 4.50 (identical to stu_1)
    { examId: 'exam_1', studentId: 'stu_3', examSubjectId: 'es_bangla', status: 'present', total: 70 },
    { examId: 'exam_1', studentId: 'stu_3', examSubjectId: 'es_math', status: 'present', total: 90 },
  ];

  const out = computeExamResults({
    exam: BASE_EXAM,
    examSubjects: BASE_SUBJECTS,
    students: BASE_STUDENTS.slice(0, 3),
    marks,
    gradingSystem: STD_SYSTEM,
    institution: {
      meritRankEnabled: true,
      meritRankCustomEnabled: true,
      meritRankBasis: 'totalMarks',
      meritRankTieMode: 'same',
      meritRankTiebreaks: [{ type: 'subject', subjects: ['Math'] }],
    },
  });

  const byId = new Map(out.rows.map((r) => [r.studentId, r]));
  // Under totalMarks basis + Math tiebreak + tieMode same: stu_1 & stu_3 share rank 1 (Math 90), stu_2 is rank 2 (Math 80) — dense ranking
  assert.equal(byId.get('stu_1').meritRank, 1);
  assert.equal(byId.get('stu_3').meritRank, 1);
  assert.equal(byId.get('stu_2').meritRank, 2);
});

test('findResultByRoll matches Bengali digits, English digits, and leading zeros', () => {
  const rows = [
    { studentId: 'stu_1', roll: '01' },
    { studentId: 'stu_2', roll: '2' },
    { studentId: 'stu_10', roll: '১০' },
  ];
  assert.equal(findResultByRoll(rows, '১')?.studentId, 'stu_1');
  assert.equal(findResultByRoll(rows, '1')?.studentId, 'stu_1');
  assert.equal(findResultByRoll(rows, '২')?.studentId, 'stu_2');
  assert.equal(findResultByRoll(rows, '02')?.studentId, 'stu_2');
  assert.equal(findResultByRoll(rows, '10')?.studentId, 'stu_10');
  assert.equal(findResultByRoll(rows, '99'), null);
  assert.equal(findResultByRoll(rows, '   '), null);
});

test('groupResultsByClassForSheet groups rows by configured class order and sorts each class by numeric roll', () => {
  const classes = [
    { id: 'c2', nameBn: 'সপ্তম', nameEn: 'Seven', order: 2 },
    { id: 'c1', nameBn: 'ষষ্ঠ', nameEn: 'Six', order: 1 },
  ];
  const rows = [
    { studentId: 's1', roll: '10', student: { classId: 'c1', roll: '10' } },
    { studentId: 's2', roll: '02', student: { classId: 'c1', roll: '02' } },
    { studentId: 's3', roll: '5', student: { classId: 'c2', roll: '5' } },
    { studentId: 's4', roll: '1', student: { classId: 'c2', roll: '1' } },
  ];

  const grouped = groupResultsByClassForSheet(rows, classes, 'bn');
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].classId, 'c1');
  assert.equal(grouped[0].className, 'ষষ্ঠ');
  assert.deepEqual(grouped[0].rows.map((r) => r.studentId), ['s2', 's1']);
  assert.equal(grouped[1].classId, 'c2');
  assert.equal(grouped[1].className, 'সপ্তম');
  assert.deepEqual(grouped[1].rows.map((r) => r.studentId), ['s4', 's3']);
});
