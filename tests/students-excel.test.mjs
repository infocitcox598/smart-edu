import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeStudentGender,
  normalizeStudentStatus,
  buildStudentsTemplateSheets,
  parseStudentsImportAoa,
} from '../js/modules/students/students-excel-service.js';

test('normalizeStudentGender and normalizeStudentStatus support Bengali and English inputs', () => {
  assert.equal(normalizeStudentGender('ছাত্র'), 'male');
  assert.equal(normalizeStudentGender('Male'), 'male');
  assert.equal(normalizeStudentGender('boy'), 'male');
  assert.equal(normalizeStudentGender('ছাত্রী'), 'female');
  assert.equal(normalizeStudentGender('F'), 'female');
  assert.equal(normalizeStudentGender('অন্যান্য'), 'other');
  assert.equal(normalizeStudentGender('unknown'), '');

  assert.equal(normalizeStudentStatus(''), 'active');
  assert.equal(normalizeStudentStatus('সক্রিয়'), 'active');
  assert.equal(normalizeStudentStatus('নিষ্ক্রিয়'), 'inactive');
  assert.equal(normalizeStudentStatus('inactive'), 'inactive');
  assert.equal(normalizeStudentStatus('প্রাক্তন'), 'archived');
  assert.equal(normalizeStudentStatus('archived'), 'archived');
});

test('buildStudentsTemplateSheets returns ASCII filename, 2 sheets, headers, and 3 sample rows', () => {
  const bnTpl = buildStudentsTemplateSheets({ lang: 'bn', scopeLabel: 'ষষ্ঠ শ্রেণি · ক' });
  assert.equal(bnTpl.filename, 'smart-edu-students-template.xlsx');
  assert.match(bnTpl.filename, /^[a-z0-9._-]+$/i);
  assert.equal(bnTpl.sheets.length, 2);
  assert.equal(bnTpl.sheets[0].aoa.length, 4); // 1 header + 3 sample rows
  assert.ok(bnTpl.sheets[0].aoa[0].some((h) => h.includes('রোল')));
  assert.ok(bnTpl.sheets[1].aoa.length > 5);

  const enTpl = buildStudentsTemplateSheets({ lang: 'en', scopeLabel: 'Class 6' });
  assert.equal(enTpl.filename, 'smart-edu-students-template.xlsx');
  assert.equal(enTpl.sheets.length, 2);
  assert.equal(enTpl.sheets[0].aoa.length, 4);
});

test('parseStudentsImportAoa parses Bengali template rows and detects duplicates and invalid entries', () => {
  const tpl = buildStudentsTemplateSheets({ lang: 'bn' });
  const header = tpl.sheets[0].aoa[0];
  const aoa = [
    header,
    ['০১', 'রাকিবুল ইসলাম', 'Rakibul Islam', 'stu-201', 'আব্দুল করিম', 'সালমা বেগম', '০১৭১১০০০০১১', 'ছাত্র', '2014-01-10', 'ঢাকা', 'সক্রিয়'],
    ['02', 'মীম আক্তার', '', 'STU-202', 'জাহাঙ্গীর আলম', '', '01811000022', 'ছাত্রী', '', '', 'নিষ্ক্রিয়'],
    ['03', 'ডুপ্লিকেট রোল', '', 'STU-203', '', '', '', '', '', '', ''],
    ['04', 'ফাইল ডুপ্লিকেট রোল', '', 'STU-204', '', '', '', '', '', '', ''],
    ['04', 'একই রোল আবার', '', 'STU-205', '', '', '', '', '', '', ''],
    ['05', 'ডুপ্লিকেট আইডি', '', 'stu-201', '', '', '', '', '', '', ''],
    ['', 'রোল ছাড়া নাম', '', '', '', '', '', '', '', '', ''],
    ['06', '', '', '', '', '', '', '', '', '', ''],
  ];

  const existing = [
    { id: 'old-1', academicYearId: 'y1', classId: 'c1', sectionId: 's1', roll: '03', studentCode: 'OLD-3' },
  ];

  const parsed = parseStudentsImportAoa({
    aoa,
    existingStudents: existing,
    scope: { academicYearId: 'y1', classId: 'c1', sectionId: 's1', groupId: 'g1' },
  });

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.stats, {
    total: 8,
    valid: 3, // rows 01, 02, and first 04
    duplicate: 3, // existing roll 03, duplicate file roll 04, duplicate file code stu-201
    invalid: 2, // missing roll, missing name
  });

  const first = parsed.rows[0];
  assert.equal(first.status, 'valid');
  assert.equal(first.data.roll, '01');
  assert.equal(first.data.studentCode, 'STU-201');
  assert.equal(first.data.mobile, '01711000011');
  assert.equal(first.data.gender, 'male');
  assert.equal(first.data.status, 'active');
  assert.equal(first.data.classId, 'c1');
  assert.equal(first.data.sectionId, 's1');

  const second = parsed.rows[1];
  assert.equal(second.status, 'valid');
  assert.equal(second.data.gender, 'female');
  assert.equal(second.data.status, 'inactive');

  assert.equal(parsed.rows[2].reason, 'existing_roll');
  assert.equal(parsed.rows[4].reason, 'file_roll');
  assert.equal(parsed.rows[5].reason, 'file_code');
  assert.equal(parsed.rows[6].status, 'invalid');
  assert.equal(parsed.rows[7].status, 'invalid');
});

test('parseStudentsImportAoa round-trips exported CSV headers (Name Bengali vs Name English)', () => {
  const aoa = [
    ['Roll', 'Student ID', 'Name (Bengali)', 'Name (English)', 'Academic Year', 'Class', 'Section', 'Group', 'Gender', 'Father Name', 'Mother Name', 'Mobile', 'DOB', 'Status'],
    ['10', 'S-10', 'আব্দুল্লাহ', 'Abdullah', '2027', 'Class 6', 'A', '', 'male', 'Rahim', 'Karima', '01900000000', '2015-03-04', 'active'],
  ];

  const parsed = parseStudentsImportAoa({
    aoa,
    existingStudents: [],
    scope: { academicYearId: 'y2', classId: 'c2', sectionId: '', groupId: '' },
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.valid, 1);
  assert.equal(parsed.rows[0].data.nameBn, 'আব্দুল্লাহ');
  assert.equal(parsed.rows[0].data.nameEn, 'Abdullah');
  assert.equal(parsed.rows[0].data.studentCode, 'S-10');
});

test('parseStudentsImportAoa rejects sheets missing Roll or Name columns', () => {
  const parsed = parseStudentsImportAoa({
    aoa: [['Foo', 'Bar'], ['1', 'Test']],
    existingStudents: [],
    scope: {},
  });
  assert.equal(parsed.ok, false);
  assert.ok(parsed.errorBn);
  assert.ok(parsed.errorEn);
});
