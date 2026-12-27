import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateStudentPayload,
  findDuplicateStudentRoll,
  findDuplicateStudentCode,
  computeStudentStats,
  buildStudentsCsv,
} from '../js/modules/students/students-service.js';

test('validateStudentPayload normalizes Bengali/English digits and optional fields', () => {
  const clean = validateStudentPayload({
    roll: '০৫',
    nameBn: 'মাহমুদুল হাসান',
    nameEn: 'Mahmudul Hasan',
    studentCode: 'stu-005',
    mobile: '০১৭১১০০০০০০',
    gender: 'male',
    status: 'active',
  });

  assert.equal(clean.roll, '০5'.replace('০', '0').replace('05', '05')); // sanity check via expected string
  assert.equal(clean.roll, '05');
  assert.equal(clean.studentCode, 'STU-005');
  assert.equal(clean.mobile, '01711000000');
  assert.equal(clean.classId, '');
  assert.equal(clean.gender, 'male');
});

test('validateStudentPayload requires roll and name', () => {
  assert.throws(() => validateStudentPayload({ roll: '', nameBn: 'করিম' }), /রোল নম্বর/);
  assert.throws(() => validateStudentPayload({ roll: '1', nameBn: '', nameEn: '' }), /নাম/);
});

test('findDuplicateStudentRoll and findDuplicateStudentCode enforce scope rules', () => {
  const list = [
    { id: 'u1', academicYearId: 'y1', classId: 'c1', sectionId: 's1', roll: '5', studentCode: 'STU-101' },
  ];

  assert.ok(findDuplicateStudentRoll(list, { academicYearId: 'y1', classId: 'c1', sectionId: 's1', roll: '৫' }));
  assert.equal(findDuplicateStudentRoll(list, { academicYearId: 'y1', classId: 'c1', sectionId: 's2', roll: '5' }), null);
  assert.equal(findDuplicateStudentRoll(list, { academicYearId: 'y1', classId: 'c1', sectionId: 's1', roll: '5' }, 'u1'), null);

  assert.ok(findDuplicateStudentCode(list, 'stu-101'));
  assert.equal(findDuplicateStudentCode(list, 'stu-101', 'u1'), null);
  assert.equal(findDuplicateStudentCode(list, ''), null);
});

test('computeStudentStats and buildStudentsCsv produce accurate Excel-safe output', () => {
  const sample = [
    { roll: '1', studentCode: 'S1', nameBn: 'আরিফ, হাসান', gender: 'male', status: 'active', academicYearId: 'y1', classId: 'c1' },
    { roll: '2', studentCode: 'S2', nameBn: 'সালমা', gender: 'female', status: 'inactive', academicYearId: 'y1', classId: 'c1' },
    { roll: '3', studentCode: 'S3', nameBn: 'তানিয়া', gender: 'female', status: 'archived', academicYearId: 'y1', classId: 'c1' },
  ];

  const stats = computeStudentStats(sample);
  assert.deepEqual(stats, {
    total: 3,
    active: 1,
    inactive: 1,
    archived: 1,
    male: 1,
    female: 2,
  });

  const csv = buildStudentsCsv(sample, {
    yearMap: new Map([['y1', '2026']]),
    classMap: new Map([['c1', 'ষষ্ঠ']]),
    sectionMap: new Map(),
    groupMap: new Map(),
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"আরিফ, হাসান"'));
  assert.ok(csv.includes('2026'));
});
