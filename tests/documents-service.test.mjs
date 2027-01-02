import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PLANNED_DOCUMENT_MODULES,
  formatCompactGp,
  buildGradingLegendRows,
  buildTranscriptModel,
  buildMarksheetFileName,
  formatTranscriptDate,
  TRANSCRIPT_THEMES,
  DEFAULT_TRANSCRIPT_OPTS,
  normalizeTranscriptOpts,
} from '../js/modules/documents/documents-service.js';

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

test('formatCompactGp formats integer and decimal grade points matching board style', () => {
  assert.equal(formatCompactGp(5), '5');
  assert.equal(formatCompactGp(4.0), '4');
  assert.equal(formatCompactGp(3.5), '3.5');
  assert.equal(formatCompactGp(0), '0');
  assert.equal(formatCompactGp(NaN), '-');
});

test('buildGradingLegendRows orders scale descending with 00-32 interval', () => {
  const legend = buildGradingLegendRows(STD_SYSTEM);
  assert.equal(legend.length, 7);
  assert.deepEqual(legend[0], { grade: 'A+', interval: '80-100', gp: '5' });
  assert.deepEqual(legend[6], { grade: 'F', interval: '00-32', gp: '0' });
});

test('buildTranscriptModel separates main, optional (additional), and Hifz excluded subjects accurately', () => {
  const examSubjects = [
    { id: 'es1', subjectId: 's1', subjectName: 'Bangla' },
    { id: 'es2', subjectId: 's2', subjectName: 'English' },
    { id: 'es3', subjectId: 's3', subjectName: 'Agriculture Studies' },
    { id: 'es4', subjectId: 's4', subjectName: 'Hifz', hifz: 'NO' },
  ];
  const masterSubjects = [
    { id: 's1', nameEn: 'Bangla', nameBn: 'বাংলা', subjectType: 'compulsory' },
    { id: 's2', nameEn: 'English', nameBn: 'ইংরেজি', subjectType: 'compulsory' },
    { id: 's3', nameEn: 'Agriculture Studies', nameBn: 'কৃষি শিক্ষা', subjectType: 'optional' },
    { id: 's4', nameEn: 'Hifz', nameBn: 'হিফজ', subjectType: 'compulsory' },
  ];
  const row = {
    gpa: 4.5,
    status: 'passed',
    subjects: [
      { examSubjectId: 'es1', subjectId: 's1', name: 'Bangla', obtained: 75, fullMarks: 100, grade: 'A', gp: 4.0, passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es2', subjectId: 's2', name: 'English', obtained: 72, fullMarks: 100, grade: 'A', gp: 4.0, passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es3', subjectId: 's3', name: 'Agriculture Studies', obtained: 88, fullMarks: 100, grade: 'A+', gp: 5.0, passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es4', subjectId: 's4', name: 'Hifz', obtained: 90, fullMarks: 100, grade: 'A+', gp: 5.0, passed: true, status: 'present', excluded: true },
    ],
  };

  const model = buildTranscriptModel({ row, examSubjects, masterSubjects, gradingSystem: STD_SYSTEM });
  assert.equal(model.mainSubjects.length, 2);
  assert.equal(model.additionalSubjects.length, 1);
  assert.equal(model.excludedSubjects.length, 1);
  assert.equal(model.hasAdditional, true);
  assert.equal(model.mainSubjects[0].sl, 1);
  assert.equal(model.mainSubjects[1].sl, 2);
  assert.equal(model.additionalSubjects[0].sl, 3);
  assert.equal(model.excludedSubjects[0].sl, 4);
  assert.equal(model.gpaWithoutAdditional, 4);
  assert.equal(model.gpaWithoutAdditionalText, '4.00');
  assert.equal(model.additionalBonus, 3);
  assert.equal(model.additionalBonusText, '3.0');
  // (4 + 4 + 3) / 2 = 5.5 -> capped at 5.00
  assert.equal(model.finalGpa, 5);
  assert.equal(model.finalGpaText, '5.00');
});

test('buildTranscriptModel sets GPA 0.00 when any main subject fails', () => {
  const row = {
    gpa: 0,
    status: 'failed',
    subjects: [
      { examSubjectId: 'es1', subjectId: 's1', name: 'Bangla', grade: 'F', gp: 0, passed: false, status: 'present', excluded: false },
      { examSubjectId: 'es2', subjectId: 's2', name: 'Agri', grade: 'A+', gp: 5, passed: true, status: 'present', excluded: false },
    ],
  };
  const masterSubjects = [
    { id: 's1', subjectType: 'compulsory' },
    { id: 's2', subjectType: 'optional' },
  ];
  const model = buildTranscriptModel({ row, examSubjects: [], masterSubjects, gradingSystem: STD_SYSTEM });
  assert.equal(model.gpaWithoutAdditionalText, '0.00');
  assert.equal(model.finalGpaText, '0.00');
});

test('buildMarksheetFileName, formatTranscriptDate, and PLANNED_DOCUMENT_MODULES behave cleanly', () => {
  assert.equal(
    buildMarksheetFileName({ roll: '4020', studentName: 'Arif Hossain/Islam' }),
    'marksheet_roll-4020_Arif-Hossain-Islam.pdf',
  );
  assert.equal(formatTranscriptDate('2026-11-07T00:00:00.000Z', 'en'), '7 November 2026.');
  assert.ok(PLANNED_DOCUMENT_MODULES.length >= 6);
  assert.ok(PLANNED_DOCUMENT_MODULES.some((m) => m.id === 'admit-card'));
  assert.ok(PLANNED_DOCUMENT_MODULES.some((m) => m.id === 'testimonial'));
});

test('DEFAULT_TRANSCRIPT_OPTS hides Institution, Centre, and Registration by default and normalizes safely', () => {
  assert.equal(DEFAULT_TRANSCRIPT_OPTS.showInstitution, false);
  assert.equal(DEFAULT_TRANSCRIPT_OPTS.showCentre, false);
  assert.equal(DEFAULT_TRANSCRIPT_OPTS.showRegistration, false);
  assert.equal(DEFAULT_TRANSCRIPT_OPTS.showSerial, true);
  assert.equal(DEFAULT_TRANSCRIPT_OPTS.showGradingScale, true);

  const normalized = normalizeTranscriptOpts({ showInstitution: true, theme: 'invalid-theme', transcriptLang: 'bn' });
  assert.equal(normalized.showInstitution, true);
  assert.equal(normalized.showCentre, false);
  assert.equal(normalized.showRegistration, false);
  assert.equal(normalized.theme, 'teal');
  assert.equal(normalized.transcriptLang, 'bn');
  assert.ok(TRANSCRIPT_THEMES.navy && TRANSCRIPT_THEMES.emerald && TRANSCRIPT_THEMES.gold);
});

test('buildTranscriptModel excludes individual status=exempt (Hifz/No) subjects from main and additional rows with continuous serials', () => {
  const row = {
    gpa: 4.5,
    status: 'passed',
    subjects: [
      { examSubjectId: 'es1', subjectId: 's1', name: 'Bangla', obtained: 80, fullMarks: 100, grade: 'A+', gp: 5, passed: true, status: 'present', excluded: false },
      { examSubjectId: 'es2', subjectId: 's2', name: 'Hifz', obtained: null, fullMarks: 100, grade: '-', gp: null, passed: true, status: 'exempt', excluded: false },
      { examSubjectId: 'es3', subjectId: 's3', name: 'English', obtained: 70, fullMarks: 100, grade: 'A', gp: 4, passed: true, status: 'present', excluded: false },
    ],
  };
  const masterSubjects = [
    { id: 's1', nameEn: 'Bangla', nameBn: 'বাংলা', subjectType: 'compulsory' },
    { id: 's2', nameEn: 'Hifz', nameBn: 'হিফজ', subjectType: 'compulsory' },
    { id: 's3', nameEn: 'English', nameBn: 'ইংরেজি', subjectType: 'compulsory' },
  ];
  const model = buildTranscriptModel({ row, examSubjects: [], masterSubjects, gradingSystem: STD_SYSTEM });
  assert.equal(model.mainSubjects.length, 2);
  assert.equal(model.additionalSubjects.length, 0);
  assert.equal(model.excludedSubjects.length, 1);
  assert.deepEqual(model.mainSubjects.map((s) => s.nameEn), ['Bangla', 'English']);
  assert.deepEqual(model.mainSubjects.map((s) => s.sl), [1, 2]);
  assert.equal(model.gpaWithoutAdditionalText, '4.50');
  assert.equal(model.finalGpaText, '4.50');
});
