import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUBJECT_PRESETS,
  validateSubjectPayload,
  findDuplicateSubject,
  computeSubjectStats,
} from '../js/modules/subjects/subjects-service.js';

test('validateSubjectPayload accepts Bengali/English digits and optional class/group', () => {
  const clean = validateSubjectPayload({
    nameBn: 'গণিত',
    nameEn: 'Mathematics',
    code: '109',
    subjectType: 'compulsory',
    fullMarks: '১০০',
    passMarks: '৩৩',
    writtenFull: '৭০',
    mcqFull: '৩০',
    practicalFull: '',
    hifz: '',
  });

  assert.equal(clean.nameBn, 'গণিত');
  assert.equal(clean.classId, '');
  assert.equal(clean.groupId, '');
  assert.equal(clean.fullMarks, 100);
  assert.equal(clean.passMarks, 33);
  assert.equal(clean.writtenFull, 70);
  assert.equal(clean.mcqFull, 30);
  assert.equal(clean.practicalFull, null);
});

test('validateSubjectPayload rejects missing name, invalid pass marks, and component overflow', () => {
  assert.throws(() => validateSubjectPayload({ nameBn: '', fullMarks: 100, passMarks: 33 }), /বাংলা অথবা ইংরেজি নাম/);
  assert.throws(() => validateSubjectPayload({ nameBn: 'বাংলা', fullMarks: 0, passMarks: 0 }), /পূর্ণমান/);
  assert.throws(() => validateSubjectPayload({ nameBn: 'বাংলা', fullMarks: 100, passMarks: 120 }), /পাস নম্বর/);
  assert.throws(
    () => validateSubjectPayload({ nameBn: 'বিজ্ঞান', fullMarks: 100, passMarks: 33, writtenFull: 70, mcqFull: 30, practicalFull: 25 }),
    /যোগফল/,
  );
});

test('findDuplicateSubject catches same name or code inside same scope only', () => {
  const existing = [
    { id: 's1', classId: 'c1', groupId: '', nameBn: 'বাংলা', nameEn: 'Bangla', code: '101' },
  ];

  assert.ok(findDuplicateSubject(existing, { classId: 'c1', groupId: '', nameBn: 'বাংলা', code: '' }));
  assert.ok(findDuplicateSubject(existing, { classId: 'c1', groupId: '', nameBn: 'অন্য নাম', code: '101' }));
  assert.equal(findDuplicateSubject(existing, { classId: 'c2', groupId: '', nameBn: 'বাংলা', code: '101' }), null);
  assert.equal(findDuplicateSubject(existing, { classId: 'c1', groupId: '', nameBn: 'বাংলা', code: '101' }, 's1'), null);
});

test('computeSubjectStats and presets have valid distributions', () => {
  const stats = computeSubjectStats([
    { subjectType: 'compulsory', hifz: '' },
    { subjectType: 'group', hifz: '' },
    { subjectType: 'optional', hifz: 'NO' },
  ]);
  assert.deepEqual(stats, {
    total: 3,
    compulsory: 1,
    groupCount: 1,
    optionalCount: 1,
    hifzExcluded: 1,
  });

  for (const preset of Object.values(SUBJECT_PRESETS)) {
    assert.ok(preset.items.length >= 5);
    for (const item of preset.items) {
      assert.doesNotThrow(() => validateSubjectPayload(item));
    }
  }
});
