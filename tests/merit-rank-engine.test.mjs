import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeMeritRanks,
  normalizeMeritRankSettings,
  getEffectiveMeritConfig,
  validateMeritRankSettings,
  formatMeritRankDisplay,
  roundToTwo,
} from '../js/modules/results/merit-rank-engine.js';

function rankMapById(results) {
  return new Map(results.map((r) => [r.studentId, r]));
}

test('1. Equal GPA: total marks decide the order under default rules', () => {
  const rows = [
    { studentId: 's1', roll: 1, gpa: 5.0, totalMarks: 780, grade: 'A+' },
    { studentId: 's2', roll: 2, gpa: 5.0, totalMarks: 825, grade: 'A+' },
    { studentId: 's3', roll: 3, gpa: 4.75, totalMarks: 850, grade: 'A' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'gpa', [], 'roll'));
  assert.equal(out.get('s2').meritRank, 1);
  assert.equal(out.get('s1').meritRank, 2);
  assert.equal(out.get('s3').meritRank, 3);
});

test('2. Equal total marks: GPA decides the order when basis is totalMarks', () => {
  const rows = [
    { studentId: 's1', roll: 1, totalMarks: 700, gpa: 4.2, grade: 'A' },
    { studentId: 's2', roll: 2, totalMarks: 700, gpa: 4.8, grade: 'A' },
    { studentId: 's3', roll: 3, totalMarks: 720, gpa: 4.5, grade: 'A' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'totalMarks', [], 'roll'));
  assert.equal(out.get('s3').meritRank, 1);
  assert.equal(out.get('s2').meritRank, 2);
  assert.equal(out.get('s1').meritRank, 3);
});

test('3. "same" mode produces dense ranks 1, 2, 2, 3', () => {
  const rows = [
    { studentId: 'A', roll: 1, totalMarks: 95, gpa: 5.0, grade: 'A+' },
    { studentId: 'B', roll: 5, totalMarks: 90, gpa: 5.0, grade: 'A+' },
    { studentId: 'C', roll: 2, totalMarks: 90, gpa: 5.0, grade: 'A+' },
    { studentId: 'D', roll: 3, totalMarks: 80, gpa: 4.5, grade: 'A' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'totalMarks', [], 'same'));
  assert.equal(out.get('A').meritRank, 1);
  assert.equal(out.get('B').meritRank, 2);
  assert.equal(out.get('C').meritRank, 2);
  assert.equal(out.get('D').meritRank, 3);
});

test('4. "roll" mode produces distinct ranks using numeric roll comparison (2 < 10 < 11)', () => {
  const rows = [
    { studentId: 'r11', roll: '11', gpa: 5.0, totalMarks: 800, grade: 'A+' },
    { studentId: 'r2', roll: '2', gpa: 5.0, totalMarks: 800, grade: 'A+' },
    { studentId: 'r10', roll: '10', gpa: 5.0, totalMarks: 800, grade: 'A+' },
    { studentId: 'rbn3', roll: '৩', gpa: 5.0, totalMarks: 800, grade: 'A+' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'gpa', [], 'roll'));
  assert.equal(out.get('r2').meritRank, 1);
  assert.equal(out.get('rbn3').meritRank, 2);
  assert.equal(out.get('r10').meritRank, 3);
  assert.equal(out.get('r11').meritRank, 4);
});

test('5. Failed students are excluded and display "-" without affecting eligible ranks', () => {
  const rows = [
    { studentId: 'p1', roll: 1, gpa: 5.0, totalMarks: 800, grade: 'A+' },
    { studentId: 'f1', roll: 2, gpa: 0.0, totalMarks: 400, grade: 'F' },
    { studentId: 'p2', roll: 3, gpa: 4.5, totalMarks: 720, grade: 'A' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'gpa', [], 'roll'));
  assert.equal(out.get('p1').meritRank, 1);
  assert.equal(out.get('f1').meritRank, null);
  assert.equal(out.get('f1').eligible, false);
  assert.equal(formatMeritRankDisplay(out.get('f1'), true), '-');
  assert.equal(out.get('p2').meritRank, 2);
});

test('6. Absent students are excluded and display "N/A"; zero score alone is not treated as absent', () => {
  const rows = [
    { studentId: 'a1', roll: 1, gpa: 0, totalMarks: 0, grade: 'অনু' },
    { studentId: 'z1', roll: 2, gpa: 3.0, totalMarks: 0, grade: 'B', status: 'passed' },
    { studentId: 'p1', roll: 3, gpa: 4.0, totalMarks: 600, grade: 'A-' },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'gpa', [], 'roll'));
  assert.equal(out.get('a1').eligible, false);
  assert.equal(out.get('a1').status, 'absent');
  assert.equal(formatMeritRankDisplay(out.get('a1'), true), 'N/A');
  assert.equal(out.get('z1').eligible, true);
  assert.equal(out.get('p1').meritRank, 1);
  assert.equal(out.get('z1').meritRank, 2);
});

test('7. Hifz subjects marked "NO" are excluded from total, average, GPA, and merit rank', () => {
  const rows = [
    {
      studentId: 's1',
      roll: 1,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 80, fullMarks: 100, gp: 5.0 },
        { name: 'ইংরেজি', obtained: 80, fullMarks: 100, gp: 5.0 },
        { name: 'হিফজ', obtained: 100, fullMarks: 100, gp: 5.0, hifz: 'NO' },
      ],
    },
    {
      studentId: 's2',
      roll: 2,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 90, fullMarks: 100, gp: 5.0 },
        { name: 'ইংরেজি', obtained: 90, fullMarks: 100, gp: 5.0 },
        { name: 'হিফজ', obtained: 50, fullMarks: 100, gp: 2.0, hifz: 'no' },
      ],
    },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'totalMarks', [], 'roll'));
  // Without Hifz "NO": s1 = 160 (80%, GPA 5), s2 = 180 (90%, GPA 5)
  assert.equal(out.get('s1').metrics.totalMarks, 160);
  assert.equal(out.get('s2').metrics.totalMarks, 180);
  assert.equal(out.get('s2').metrics.average, 90);
  assert.equal(out.get('s2').meritRank, 1);
  assert.equal(out.get('s1').meritRank, 2);
});

test('8. Average percentage is rounded to two decimal places before comparison', () => {
  assert.equal(roundToTwo(85.554), 85.55);
  assert.equal(roundToTwo(85.555), 85.56);

  const rows = [
    { studentId: 'a', roll: 2, average: 85.551, gpa: 5.0, totalMarks: 500, grade: 'A+' },
    { studentId: 'b', roll: 1, average: 85.554, gpa: 5.0, totalMarks: 500, grade: 'A+' },
  ];
  // Both round to 85.55 -> tie! In 'same' mode, both must get rank 1
  const out = rankMapById(computeMeritRanks(rows, 'average', [], 'same'));
  assert.equal(out.get('a').meritRank, 1);
  assert.equal(out.get('b').meritRank, 1);
});

test('9. Custom subject priority works in configured order', () => {
  const rows = [
    {
      studentId: 'eng',
      roll: 1,
      gpa: 5.0,
      totalMarks: 180,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 85, fullMarks: 100 },
        { name: 'ইংরেজি', obtained: 95, fullMarks: 100 },
      ],
    },
    {
      studentId: 'ban',
      roll: 2,
      gpa: 5.0,
      totalMarks: 180,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 95, fullMarks: 100 },
        { name: 'ইংরেজি', obtained: 85, fullMarks: 100 },
      ],
    },
  ];
  const out = rankMapById(
    computeMeritRanks(rows, 'gpa', [{ type: 'subject', subjects: ['বাংলা', 'ইংরেজি'] }], 'roll'),
  );
  assert.equal(out.get('ban').meritRank, 1);
  assert.equal(out.get('eng').meritRank, 2);
});

test('10. Multiple subject priorities break secondary ties in exact order', () => {
  const rows = [
    {
      studentId: 's1',
      roll: 1,
      gpa: 5.0,
      totalMarks: 270,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 90, fullMarks: 100 },
        { name: 'ইংরেজি', obtained: 88, fullMarks: 100 },
        { name: 'গণিত', obtained: 92, fullMarks: 100 },
      ],
    },
    {
      studentId: 's2',
      roll: 2,
      gpa: 5.0,
      totalMarks: 270,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: 90, fullMarks: 100 },
        { name: 'ইংরেজি', obtained: 92, fullMarks: 100 },
        { name: 'গণিত', obtained: 88, fullMarks: 100 },
      ],
    },
  ];
  const out = rankMapById(
    computeMeritRanks(
      rows,
      'gpa',
      [{ type: 'subject', subjects: ['বাংলা', 'ইংরেজি', 'গণিত'] }],
      'roll',
    ),
  );
  assert.equal(out.get('s2').meritRank, 1);
  assert.equal(out.get('s1').meritRank, 2);
});

test('11. Missing subjects are handled safely (valid mark > missing, missing for both creates no diff)', () => {
  const rows = [
    {
      studentId: 'hasSubj',
      roll: 3,
      gpa: 5.0,
      totalMarks: 500,
      grade: 'A+',
      subjects: [{ name: 'গণিত', obtained: 85, fullMarks: 100 }],
    },
    {
      studentId: 'missA',
      roll: 2,
      gpa: 5.0,
      totalMarks: 500,
      grade: 'A+',
      subjects: [],
    },
    {
      studentId: 'missB',
      roll: 1,
      gpa: 5.0,
      totalMarks: 500,
      grade: 'A+',
      subjects: [],
    },
  ];
  const out = rankMapById(
    computeMeritRanks(rows, 'gpa', [{ type: 'subject', subjects: ['গণিত'] }], 'same'),
  );
  assert.equal(out.get('hasSubj').meritRank, 1);
  assert.equal(out.get('missA').meritRank, 2);
  assert.equal(out.get('missB').meritRank, 2);
});

test('12. Missing Firestore/institution settings use safe default values', () => {
  const normalized = normalizeMeritRankSettings({});
  assert.deepEqual(normalized, {
    meritRankEnabled: true,
    meritRankCustomEnabled: false,
    meritRankBasis: 'gpa',
    meritRankTiebreaks: [],
    meritRankTieMode: 'roll',
  });

  const legacyNull = normalizeMeritRankSettings(null);
  assert.equal(legacyNull.meritRankEnabled, true);
  assert.equal(legacyNull.meritRankBasis, 'gpa');
  assert.equal(legacyNull.meritRankTieMode, 'roll');
});

test('13. Custom mode OFF always uses default rules even when custom fields exist', () => {
  const inst = {
    meritRankEnabled: true,
    meritRankCustomEnabled: false,
    meritRankBasis: 'average',
    meritRankTiebreaks: [{ type: 'subject', subjects: ['বাংলা'] }],
    meritRankTieMode: 'same',
  };
  const cfg = getEffectiveMeritConfig(inst);
  assert.deepEqual(cfg, {
    meritRankEnabled: true,
    customEnabled: false,
    basis: 'gpa',
    tiebreaks: [],
    tieMode: 'roll',
  });
});

test('14. Original input objects and arrays are never mutated', () => {
  const original = [
    {
      studentId: 'x',
      roll: 2,
      gpa: 4.5,
      totalMarks: 700,
      grade: 'A',
      subjects: [{ name: 'বাংলা', obtained: 75, fullMarks: 100 }],
    },
    {
      studentId: 'y',
      roll: 1,
      gpa: 5.0,
      totalMarks: 800,
      grade: 'A+',
      subjects: [{ name: 'বাংলা', obtained: 90, fullMarks: 100 }],
    },
  ];
  const snapshot = JSON.stringify(original);
  const instSnapshot = { meritRankBasis: 'gpa', meritRankTiebreaks: [{ type: 'subject', subjects: [' বাংলা ', 'বাংলা'] }] };
  const instBefore = JSON.stringify(instSnapshot);

  computeMeritRanks(original, 'gpa', [{ type: 'subject', subjects: ['বাংলা'] }], 'roll');
  normalizeMeritRankSettings(instSnapshot);

  assert.equal(JSON.stringify(original), snapshot);
  assert.equal(JSON.stringify(instSnapshot), instBefore);
});

test('Extra: Disabled institution hides merit rank display & validator catches empty subject row', () => {
  assert.equal(formatMeritRankDisplay({ eligible: true, meritRank: 1, status: 'passed' }, false), null);
  const invalid = validateMeritRankSettings({
    meritRankCustomEnabled: true,
    meritRankBasis: 'gpa',
    meritRankTiebreaks: [{ type: 'subject', subjects: ['   '] }],
    meritRankTieMode: 'same',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length > 0);
});

test('Regression: Hifz "NO" score never leaks into totals when remaining counted subjects are absent', () => {
  const rows = [
    {
      studentId: 'onlyHifz',
      roll: 1,
      totalMarks: 95,
      average: 95,
      gpa: 5.0,
      grade: 'A+',
      subjects: [
        { name: 'বাংলা', obtained: null, fullMarks: 100, status: 'absent' },
        { name: 'হিফজ', obtained: 95, fullMarks: 100, gp: 5.0, hifz: 'NO' },
      ],
    },
  ];
  const out = rankMapById(computeMeritRanks(rows, 'totalMarks', [], 'roll'));
  assert.equal(out.get('onlyHifz').metrics.totalMarks, null);
  assert.equal(out.get('onlyHifz').metrics.average, null);
  assert.equal(out.get('onlyHifz').metrics.gpa, null);
  assert.equal(out.get('onlyHifz').eligible, false);
  assert.equal(out.get('onlyHifz').meritRank, null);
});
