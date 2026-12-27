import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STANDARD_GRADING_ID,
  STANDARD_GRADING_SCALE,
  buildStandardGradingSystem,
  validateGradingScale,
  resolveGradeFromPercentage,
} from '../js/modules/grading/grading-service.js';

test('STANDARD_GRADING_SCALE has Bangladesh GPA 5.00 structure', () => {
  assert.equal(STANDARD_GRADING_ID, 'std-gpa-5');
  assert.equal(STANDARD_GRADING_SCALE.length, 7);

  const built = buildStandardGradingSystem();
  assert.equal(built.id, 'std-gpa-5');
  assert.equal(built.isBuiltIn, true);
  assert.equal(built.isDefault, true);
  assert.equal(built.maxGpa, 5.0);
  assert.equal(built.scale.length, 7);
});

test('validateGradingScale sorts descending by min and computes maxGpa', () => {
  const result = validateGradingScale([
    { grade: 'F', min: 0, max: 39, gp: 0 },
    { grade: 'A', min: 80, max: 100, gp: 4 },
    { grade: 'B', min: 40, max: 79, gp: 3 },
  ]);

  assert.equal(result.maxGpa, 4);
  assert.deepEqual(
    result.scale.map((r) => r.grade),
    ['A', 'B', 'F'],
  );
});

test('validateGradingScale rejects empty scale, missing grade, and invalid ranges', () => {
  assert.throws(() => validateGradingScale([]), /কমপক্ষে একটি গ্রেড ধাপ/);
  assert.throws(() => validateGradingScale([{ grade: '', min: 0, max: 100, gp: 5 }]), /গ্রেড অক্ষর/);
  assert.throws(() => validateGradingScale([{ grade: 'A', min: 90, max: 80, gp: 5 }]), /নম্বরের সীমা/);
  assert.throws(() => validateGradingScale([{ grade: 'A', min: 0, max: 105, gp: 5 }]), /নম্বরের সীমা/);
  assert.throws(() => validateGradingScale([{ grade: 'A', min: 0, max: 100, gp: -1 }]), /পয়েন্ট/);
});

test('resolveGradeFromPercentage resolves all standard GPA 5.00 boundaries without gaps', () => {
  assert.deepEqual(
    [100, 80, 79.6, 70, 69.9, 60, 50, 40, 33, 32.9, 0].map((p) => {
      const r = resolveGradeFromPercentage(p);
      return [p, r.grade, r.gp, r.passed];
    }),
    [
      [100, 'A+', 5.0, true],
      [80, 'A+', 5.0, true],
      [79.6, 'A', 4.0, true],
      [70, 'A', 4.0, true],
      [69.9, 'A-', 3.5, true],
      [60, 'A-', 3.5, true],
      [50, 'B', 3.0, true],
      [40, 'C', 2.0, true],
      [33, 'D', 1.0, true],
      [32.9, 'F', 0.0, false],
      [0, 'F', 0.0, false],
    ],
  );
});

test('resolveGradeFromPercentage supports custom grading scales and invalid inputs', () => {
  const custom4 = {
    scale: [
      { grade: 'A', min: 85, max: 100, gp: 4.0, remarkBn: 'উত্তম', remarkEn: 'Excellent' },
      { grade: 'B', min: 65, max: 84, gp: 3.0, remarkBn: 'ভালো', remarkEn: 'Good' },
      { grade: 'C', min: 50, max: 64, gp: 2.0, remarkBn: 'পাস', remarkEn: 'Pass' },
      { grade: 'F', min: 0, max: 49, gp: 0.0, remarkBn: 'ফেল', remarkEn: 'Fail' },
    ],
  };

  assert.equal(resolveGradeFromPercentage(90, custom4).grade, 'A');
  assert.equal(resolveGradeFromPercentage(84.7, custom4).grade, 'B');
  assert.equal(resolveGradeFromPercentage(50, custom4).gp, 2.0);
  assert.equal(resolveGradeFromPercentage(49.5, custom4).passed, false);
  assert.equal(resolveGradeFromPercentage(NaN, custom4).grade, '-');
  assert.equal(resolveGradeFromPercentage(NaN, custom4).passed, false);
});
