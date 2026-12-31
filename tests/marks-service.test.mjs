import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseMarkInput,
  compareStudentsByRoll,
  buildMarkRecordId,
  hasComponentMarks,
  evaluateMarkEntry,
  computeEntryStats,
  computeStudentSummary,
  parseQuickStudentLines,
  parseMatrixCellInput,
  formatMatrixCellValue,
  evaluateMatrixCell,
} from '../js/modules/marks/marks-service.js';

const STD_SYSTEM = {
  id: 'std-gpa-5',
  scale: [
    { grade: 'A+', min: 80, max: 100, gp: 5.0, remarkBn: 'অসাধারণ', remarkEn: 'Outstanding' },
    { grade: 'A', min: 70, max: 79, gp: 4.0, remarkBn: 'খুব ভালো', remarkEn: 'Very Good' },
    { grade: 'A-', min: 60, max: 69, gp: 3.5, remarkBn: 'ভালো', remarkEn: 'Good' },
    { grade: 'B', min: 50, max: 59, gp: 3.0, remarkBn: 'সন্তোষজনক', remarkEn: 'Satisfactory' },
    { grade: 'C', min: 40, max: 49, gp: 2.0, remarkBn: 'মোটামুটি', remarkEn: 'Average' },
    { grade: 'D', min: 33, max: 39, gp: 1.0, remarkBn: 'উত্তীর্ণ', remarkEn: 'Pass' },
    { grade: 'F', min: 0, max: 32, gp: 0.0, remarkBn: 'অকৃতকার্য', remarkEn: 'Fail' },
  ],
};

test('parseMarkInput handles Bengali & English digits, blanks, decimals, and invalid strings', () => {
  assert.equal(parseMarkInput(''), null);
  assert.equal(parseMarkInput('   '), null);
  assert.equal(parseMarkInput(null), null);
  assert.equal(parseMarkInput('78.5'), 78.5);
  assert.equal(parseMarkInput('৮৫'), 85);
  assert.equal(parseMarkInput('৭৯.৫'), 79.5);
  assert.equal(parseMarkInput(0), 0);
  assert.ok(Number.isNaN(parseMarkInput('abc')));
  assert.ok(Number.isNaN(parseMarkInput('12a')));
});

test('compareStudentsByRoll sorts Bengali and English rolls numerically', () => {
  const list = [
    { roll: '10', name: 'Ten' },
    { roll: '২', name: 'Two' },
    { roll: '11', name: 'Eleven' },
    { roll: '1', name: 'One' },
  ];
  list.sort(compareStudentsByRoll);
  assert.deepEqual(list.map((s) => s.name), ['One', 'Two', 'Ten', 'Eleven']);
});

test('evaluateMarkEntry validates direct marks against fullMarks, passMarks, and custom scale', () => {
  const esub = { fullMarks: 100, passMarks: 33 };

  const blank = evaluateMarkEntry({ directTotal: '', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(blank.isEmpty, true);
  assert.equal(blank.valid, true);
  assert.equal(blank.grade, '-');

  const top = evaluateMarkEntry({ directTotal: '৮৪', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(top.valid, true);
  assert.equal(top.total, 84);
  assert.equal(top.grade, 'A+');
  assert.equal(top.gp, 5.0);
  assert.equal(top.passed, true);

  const failByPassMarks = evaluateMarkEntry({ directTotal: '32', examSubject: { fullMarks: 100, passMarks: 40 }, gradingSystem: STD_SYSTEM });
  assert.equal(failByPassMarks.passed, false);
  assert.equal(failByPassMarks.grade, 'F');
  assert.equal(failByPassMarks.gp, 0);

  const over = evaluateMarkEntry({ directTotal: '101', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(over.valid, false);
  assert.ok(over.fieldErrors.directTotal);

  const negative = evaluateMarkEntry({ directTotal: '-5', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(negative.valid, false);
});

test('evaluateMarkEntry handles Written/MCQ/Practical components and out-of-range checks', () => {
  const esub = { fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null };
  assert.equal(hasComponentMarks(esub), true);

  const ok = evaluateMarkEntry({ written: '৫৫', mcq: '25', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(ok.valid, true);
  assert.equal(ok.total, 80);
  assert.equal(ok.grade, 'A+');

  const badMcq = evaluateMarkEntry({ written: '50', mcq: '35', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(badMcq.valid, false);
  assert.ok(badMcq.fieldErrors.mcq);
  assert.equal(badMcq.fieldErrors.written, undefined);
});

test('evaluateMarkEntry handles absent and exempt statuses accurately', () => {
  const esub = { fullMarks: 100, passMarks: 33 };
  const abs = evaluateMarkEntry({ status: 'absent', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(abs.valid, true);
  assert.equal(abs.total, 0);
  assert.equal(abs.grade, 'ABS');
  assert.equal(abs.passed, false);

  const ex = evaluateMarkEntry({ status: 'exempt', examSubject: esub, gradingSystem: STD_SYSTEM });
  assert.equal(ex.valid, true);
  assert.equal(ex.total, null);
  assert.equal(ex.grade, 'EX');
  assert.equal(ex.passed, true);
});

test('computeEntryStats and computeStudentSummary respect Hifz NO exclusion', () => {
  const esub = { fullMarks: 100, passMarks: 33 };
  const stats = computeEntryStats([
    evaluateMarkEntry({ directTotal: '80', examSubject: esub, gradingSystem: STD_SYSTEM }),
    evaluateMarkEntry({ directTotal: '20', examSubject: esub, gradingSystem: STD_SYSTEM }),
    evaluateMarkEntry({ status: 'absent', examSubject: esub, gradingSystem: STD_SYSTEM }),
    evaluateMarkEntry({ status: 'exempt', examSubject: esub, gradingSystem: STD_SYSTEM }),
    evaluateMarkEntry({ directTotal: '', examSubject: esub, gradingSystem: STD_SYSTEM }),
  ]);

  assert.equal(stats.totalStudents, 5);
  assert.equal(stats.enteredCount, 4);
  assert.equal(stats.pendingCount, 1);
  assert.equal(stats.absentCount, 1);
  assert.equal(stats.exemptCount, 1);
  assert.equal(stats.passedCount, 1);
  assert.equal(stats.failedCount, 2);

  const summary = computeStudentSummary([
    {
      examSubject: { fullMarks: 100, hifz: '' },
      evaluation: evaluateMarkEntry({ directTotal: '80', examSubject: esub, gradingSystem: STD_SYSTEM }),
    },
    {
      examSubject: { fullMarks: 100, hifz: 'NO' },
      evaluation: evaluateMarkEntry({ directTotal: '10', examSubject: esub, gradingSystem: STD_SYSTEM }),
    },
  ]);

  assert.equal(summary.countedSubjects, 1);
  assert.equal(summary.totalObtained, 80);
  assert.equal(summary.gpa, 5.0);
  assert.equal(summary.status, 'pass');
});

test('parseQuickStudentLines parses Bengali/English rolls with varied separators & deterministic mark IDs', () => {
  const { parsed, errors } = parseQuickStudentLines(`
    1, মাহমুদুল হাসান
    ২\tআরিফুল ইসলাম
    3 - সালমা আক্তার
    ৪ ফাতেমা খাতুন
  `);
  assert.equal(errors.length, 0);
  assert.deepEqual(parsed, [
    { roll: '1', name: 'মাহমুদুল হাসান' },
    { roll: '2', name: 'আরিফুল ইসলাম' },
    { roll: '3', name: 'সালমা আক্তার' },
    { roll: '4', name: 'ফাতেমা খাতুন' },
  ]);

  assert.equal(buildMarkRecordId('ex1', 'st1', 'es1'), 'mk_ex1_st1_es1');
});

test('matrix cell helpers handle Bengali/English marks, Ab/A/অনু. absent, No/নাই/E/অব্যা exempt, and component subjects', () => {
  assert.deepEqual(parseMatrixCellInput(''), { status: 'present', directTotal: '', token: 'empty' });
  assert.deepEqual(parseMatrixCellInput('a'), { status: 'absent', directTotal: '', token: 'absent' });
  assert.deepEqual(parseMatrixCellInput('Ab'), { status: 'absent', directTotal: '', token: 'absent' });
  assert.deepEqual(parseMatrixCellInput('AB'), { status: 'absent', directTotal: '', token: 'absent' });
  assert.deepEqual(parseMatrixCellInput('অনু'), { status: 'absent', directTotal: '', token: 'absent' });
  assert.deepEqual(parseMatrixCellInput('অনু.'), { status: 'absent', directTotal: '', token: 'absent' });
  assert.deepEqual(parseMatrixCellInput('No'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('no'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('NO'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('নাই'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('না'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('E'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('অব্যা'), { status: 'exempt', directTotal: '', token: 'exempt' });
  assert.deepEqual(parseMatrixCellInput('৮২'), { status: 'present', directTotal: '৮২', token: 'mark' });

  assert.equal(formatMatrixCellValue(null), '');
  assert.equal(formatMatrixCellValue({ status: 'absent', total: 0 }), 'Ab');
  assert.equal(formatMatrixCellValue({ status: 'exempt', total: null }), 'No');
  assert.equal(formatMatrixCellValue({ status: 'present', total: 76.5 }), '76.5');

  const compSubject = { fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: null };
  const ok = evaluateMatrixCell({ rawValue: '৮৫', examSubject: compSubject, gradingSystem: STD_SYSTEM });
  assert.equal(ok.evaluation.valid, true);
  assert.equal(ok.evaluation.total, 85);
  assert.equal(ok.evaluation.grade, 'A+');

  const abs = evaluateMatrixCell({ rawValue: 'Ab', examSubject: compSubject, gradingSystem: STD_SYSTEM });
  assert.equal(abs.evaluation.valid, true);
  assert.equal(abs.evaluation.status, 'absent');
  assert.equal(abs.evaluation.grade, 'ABS');

  const noEval = evaluateMatrixCell({ rawValue: 'No', examSubject: compSubject, gradingSystem: STD_SYSTEM });
  assert.equal(noEval.evaluation.valid, true);
  assert.equal(noEval.evaluation.status, 'exempt');
  assert.equal(noEval.evaluation.grade, 'EX');

  // Marking 1 of 3 subjects as "No" excludes it from totals, average, and GPA
  const sub = { fullMarks: 100, passMarks: 33 };
  const summaryWithNo = computeStudentSummary([
    { examSubject: sub, evaluation: evaluateMatrixCell({ rawValue: '80', examSubject: sub, gradingSystem: STD_SYSTEM }).evaluation },
    { examSubject: sub, evaluation: evaluateMatrixCell({ rawValue: '60', examSubject: sub, gradingSystem: STD_SYSTEM }).evaluation },
    { examSubject: sub, evaluation: evaluateMatrixCell({ rawValue: 'No', examSubject: sub, gradingSystem: STD_SYSTEM }).evaluation },
  ]);
  assert.equal(summaryWithNo.countedSubjects, 2);
  assert.equal(summaryWithNo.totalFull, 200);
  assert.equal(summaryWithNo.totalObtained, 140);
  assert.equal(summaryWithNo.percentage, 70);
  assert.equal(summaryWithNo.gpa, 4.25);
  assert.equal(summaryWithNo.status, 'pass');

  const over = evaluateMatrixCell({ rawValue: '105', examSubject: compSubject, gradingSystem: STD_SYSTEM });
  assert.equal(over.evaluation.valid, false);
  assert.ok(over.evaluation.errors.length > 0);
});
