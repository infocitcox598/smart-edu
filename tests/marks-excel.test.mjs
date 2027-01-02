import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeHeaderLabel,
  normalizeRollKey,
  sanitizeSheetName,
  buildMarksExcelFileName,
  aoaToCsvUtf8Bom,
  buildSubjectTemplateSheets,
  buildMatrixTemplateSheets,
  parseSubjectImportAoa,
  parseMatrixImportAoa,
} from '../js/modules/marks/marks-excel-service.js';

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

const STUDENTS = [
  { id: 's1', roll: '1', nameBn: 'মাহমুদুল হাসান', nameEn: 'Mahmudul Hasan' },
  { id: 's2', roll: '2', nameBn: 'সালমা আক্তার', nameEn: 'Salma Akter' },
  { id: 's3', roll: '10', nameBn: 'আরিফুল ইসলাম', nameEn: 'Ariful Islam' },
];

test('normalizeHeaderLabel, normalizeRollKey, sanitizeSheetName, and filename builder work cleanly', () => {
  assert.equal(normalizeHeaderLabel('বাংলা (100)'), 'বাংলা');
  assert.equal(normalizeHeaderLabel('আকাইদ (100 · বাদ)'), 'আকাইদ');
  assert.equal(normalizeHeaderLabel('Marks (100)'), 'marks');
  assert.equal(normalizeRollKey('01'), 'num:1');
  assert.equal(normalizeRollKey('০১'), 'num:1');
  assert.equal(normalizeRollKey('1'), 'num:1');
  assert.equal(normalizeRollKey('১০'), 'num:10');
  assert.equal(sanitizeSheetName('Math / Sec:A * 2027?'), 'Math Sec A 2027');
  const fname = buildMarksExcelFileName({ examName: 'Annual Exam', label: 'বাংলা', mode: 'subject' });
  assert.match(fname, /^[a-z0-9_-]+\.xlsx$/);
  const csv = aoaToCsvUtf8Bom([['রোল', 'নাম'], ['1', 'A, "B"']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"A, ""B"""'));
});

test('buildSubjectTemplateSheets pre-fills students, existing marks, and sample rows when empty', () => {
  const exam = { id: 'e1', nameBn: 'বার্ষিক পরীক্ষা', nameEn: 'Annual Exam' };
  const examSubject = { id: 'es1', subjectName: 'বাংলা', fullMarks: 100, passMarks: 33 };
  const existingMarkMap = new Map([
    ['s1', { status: 'present', total: 84 }],
    ['s2', { status: 'absent', total: 0 }],
    ['s3', { status: 'exempt', total: null }],
  ]);

  const spec = buildSubjectTemplateSheets({
    exam,
    examSubject,
    students: STUDENTS,
    existingMarkMap,
    lang: 'bn',
    noLabel: 'প্রযোজ্য নয়',
  });
  assert.equal(spec.sheets.length, 2);
  assert.equal(spec.sheets[0].aoa.length, 4); // header + 3 students
  assert.equal(spec.sheets[0].aoa[1][2], 84);
  assert.equal(spec.sheets[0].aoa[2][3], 'Ab');
  assert.equal(spec.sheets[0].aoa[3][3], 'No');

  const emptySpec = buildSubjectTemplateSheets({
    exam,
    examSubject: { id: 'es2', subjectName: 'গণিত', fullMarks: 100, writtenFull: 70, mcqFull: 30 },
    students: [],
    lang: 'bn',
  });
  assert.equal(emptySpec.sheets[0].aoa.length, 4); // header + 3 example rows
  assert.equal(emptySpec.sheets[0].aoa[0].length, 5); // Roll, Name, Written, MCQ, Status
});

test('parseSubjectImportAoa handles Bengali digits, Ab, No, invalid, unmatched, and duplicates', () => {
  const examSubject = { id: 'es1', subjectName: 'বাংলা', fullMarks: 100, passMarks: 33 };
  const aoa = [
    ['রোল (Roll)', 'শিক্ষার্থীর নাম', 'প্রাপ্ত নম্বর (Marks - 100)', 'অবস্থা (Ab/No)'],
    ['০১', 'মাহমুদুল হাসান', '৮৫', ''],
    ['2', 'সালমা আক্তার', '', 'Ab'],
    ['10', 'আরিফুল ইসলাম', 'No', ''],
    ['99', 'অচেনা শিক্ষার্থী', '70', ''],
    ['1', 'মাহমুদুল হাসান', '105', ''],
  ];

  const parsed = parseSubjectImportAoa({ aoa, examSubject, students: STUDENTS, gradingSystem: STD_SYSTEM });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.valid, 3);
  assert.equal(parsed.stats.absent, 1);
  assert.equal(parsed.stats.exempt, 1);
  assert.equal(parsed.stats.invalid, 1);
  assert.equal(parsed.stats.unmatched, 1);
  assert.equal(parsed.stats.duplicates, 1);
  assert.equal(parsed.rows[0].evaluation.total, 85);
  assert.equal(parsed.rows[1].evaluation.status, 'absent');
  assert.equal(parsed.rows[2].evaluation.status, 'exempt');
});

test('parseSubjectImportAoa parses Written/MCQ component columns accurately', () => {
  const examSubject = { id: 'es2', subjectName: 'বিজ্ঞান', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30 };
  const aoa = [
    ['Roll', 'Student Name', 'Written (70)', 'MCQ (30)', 'Status (Ab/No)'],
    ['01', 'Mahmudul Hasan', '৫৫', '২৫', ''],
    ['02', 'Salma Akter', '40', '35', ''], // MCQ out of range
  ];
  const parsed = parseSubjectImportAoa({ aoa, examSubject, students: STUDENTS, gradingSystem: STD_SYSTEM });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.valid, 1);
  assert.equal(parsed.stats.invalid, 1);
  assert.equal(parsed.rows[0].evaluation.total, 80);
  assert.equal(parsed.rows[0].evaluation.grade, 'A+');
});

test('buildMatrixTemplateSheets and parseMatrixImportAoa handle full class sheets with Ab/No', () => {
  const exam = { id: 'e1', nameBn: 'বার্ষিক', nameEn: 'Annual' };
  const examSubjects = [
    { id: 'es1', subjectName: 'বাংলা', subjectCode: 'BAN', fullMarks: 100, passMarks: 33 },
    { id: 'es2', subjectName: 'ইংরেজি', subjectCode: 'ENG', fullMarks: 100, passMarks: 33 },
    { id: 'es3', subjectName: 'আকাইদ', subjectCode: 'AKD', fullMarks: 100, passMarks: 33, hifz: 'NO' },
  ];

  const tpl = buildMatrixTemplateSheets({ exam, classLabel: 'Class 5', examSubjects, students: STUDENTS, lang: 'bn' });
  assert.equal(tpl.sheets[0].aoa[0].length, 5); // Roll, Name, 3 subjects
  assert.equal(tpl.sheets[0].aoa.length, 4);

  const uploaded = [
    ['রোল (Roll)', 'শিক্ষার্থীর নাম', 'বাংলা (100)', 'ইংরেজি (100)', 'আকাইদ (100 · বাদ)'],
    ['০১', 'মাহমুদুল হাসান', '৮০', '60', 'No'],
    ['2', 'সালমা আক্তার', 'Ab', '', '88'],
    ['99', 'Unknown', '50', '50', '50'],
  ];

  const parsed = parseMatrixImportAoa({ aoa: uploaded, examSubjects, students: STUDENTS, gradingSystem: STD_SYSTEM });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.matchedSubjects.length, 3);
  assert.equal(parsed.stats.studentsMatched, 2);
  assert.equal(parsed.stats.validCells, 5);
  assert.equal(parsed.stats.absentCells, 1);
  assert.equal(parsed.stats.exemptCells, 1);
  assert.equal(parsed.stats.blankCells, 1);
  assert.equal(parsed.stats.unmatchedRows, 1);
});
