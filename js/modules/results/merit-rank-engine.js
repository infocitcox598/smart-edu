/**
 * Smart Edu — Common Merit Ranking Calculation Engine
 * Pure, UI-independent, database-independent ES module.
 * All result screens, tabulation sheets, marksheets, and exports should
 * import and reuse this single engine to guarantee consistent rankings.
 */

export const VALID_BASES = ['average', 'totalMarks', 'gpa'];
export const VALID_TIEBREAK_TYPES = ['average', 'totalMarks', 'subject'];
export const VALID_TIE_MODES = ['same', 'roll'];

export const DEFAULT_MERIT_RANK_SETTINGS = Object.freeze({
  meritRankEnabled: true,
  meritRankCustomEnabled: false,
  meritRankBasis: 'gpa',
  meritRankTiebreaks: Object.freeze([]),
  meritRankTieMode: 'roll',
});

const BN_TO_EN_DIGITS = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const ABSENT_STATUSES = new Set(['absent', 'abs', 'অনু', 'অনুপস্থিত']);
const FAIL_STATUSES = new Set(['fail', 'failed', 'f', 'অকৃতকার্য']);
const INVALID_STATUSES = new Set(['invalid', 'incomplete', 'error', 'pending', 'draft']);
const ABSENT_GRADES = new Set(['অনু', 'অনুপস্থিত', 'ABS', 'ABSENT']);

/**
 * Converts Bengali numerals (০-৯) to ASCII digits (0-9) for reliable numeric parsing.
 */
export function normalizeDigits(value) {
  return String(value ?? '').replace(/[০-৯]/g, (ch) => BN_TO_EN_DIGITS[ch] ?? ch);
}

/**
 * Normalizes a subject name for consistent Bengali/English matching.
 */
export function normalizeSubjectName(name) {
  return String(name ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Parses a numeric value safely (handles numeric strings and Bengali digits).
 * Returns null if the value is missing, blank, or not a finite number.
 */
export function parseNumeric(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = normalizeDigits(value).replace(/,/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parses a roll number for numeric ascending comparison (e.g., 2 < 10 < 11).
 */
export function parseRoll(value) {
  const num = parseNumeric(value);
  return num !== null && num >= 0 ? num : null;
}

/**
 * Rounds a number to exactly two decimal places before comparison.
 */
export function roundToTwo(value) {
  const num = parseNumeric(value);
  if (num === null) return null;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Sanitizes and deduplicates a list of subject names while preserving order.
 */
export function sanitizeSubjectList(subjects) {
  if (!Array.isArray(subjects)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of subjects) {
    const trimmed = String(raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const key = normalizeSubjectName(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Validates and normalizes tiebreak priority rows without mutating input.
 */
export function normalizeTiebreaks(rawTiebreaks) {
  if (!Array.isArray(rawTiebreaks)) return [];
  const out = [];
  for (const item of rawTiebreaks) {
    if (!item || typeof item !== 'object') continue;
    const type = VALID_TIEBREAK_TYPES.includes(item.type) ? item.type : null;
    if (!type) continue;
    const subjects = type === 'subject' ? sanitizeSubjectList(item.subjects) : [];
    out.push({ type, subjects });
  }
  return out;
}

/**
 * Centralized merit ranking settings normalizer.
 * Returns safe, validated defaults for legacy or incomplete institution records
 * without mutating the original object.
 */
export function normalizeMeritRankSettings(instituteData) {
  const source = instituteData && typeof instituteData === 'object' ? instituteData : {};

  const meritRankEnabled =
    typeof source.meritRankEnabled === 'boolean' ? source.meritRankEnabled : true;

  const meritRankCustomEnabled =
    typeof source.meritRankCustomEnabled === 'boolean' ? source.meritRankCustomEnabled : false;

  const meritRankBasis = VALID_BASES.includes(source.meritRankBasis)
    ? source.meritRankBasis
    : DEFAULT_MERIT_RANK_SETTINGS.meritRankBasis;

  const meritRankTiebreaks = normalizeTiebreaks(source.meritRankTiebreaks);

  const meritRankTieMode = VALID_TIE_MODES.includes(source.meritRankTieMode)
    ? source.meritRankTieMode
    : DEFAULT_MERIT_RANK_SETTINGS.meritRankTieMode;

  return {
    meritRankEnabled,
    meritRankCustomEnabled,
    meritRankBasis,
    meritRankTiebreaks,
    meritRankTieMode,
  };
}

/**
 * Validates merit ranking settings before persisting.
 */
export function validateMeritRankSettings(raw) {
  const errors = [];
  const input = raw && typeof raw === 'object' ? raw : {};

  if (input.meritRankBasis !== undefined && !VALID_BASES.includes(input.meritRankBasis)) {
    errors.push('মেধাক্রমের মূল ভিত্তি সঠিক নয়।');
  }

  if (input.meritRankTieMode !== undefined && !VALID_TIE_MODES.includes(input.meritRankTieMode)) {
    errors.push('সমান হলে নির্ধারণের নিয়ম সঠিক নয়।');
  }

  if (input.meritRankTiebreaks !== undefined && !Array.isArray(input.meritRankTiebreaks)) {
    errors.push('অগ্রাধিকারের তালিকা সঠিক ফরম্যাটে নেই।');
  } else if (Array.isArray(input.meritRankTiebreaks)) {
    for (let i = 0; i < input.meritRankTiebreaks.length; i += 1) {
      const row = input.meritRankTiebreaks[i];
      if (!row || !VALID_TIEBREAK_TYPES.includes(row.type)) {
        errors.push(`${i + 1} নম্বর অগ্রাধিকারের ধরন সঠিক নয়।`);
        continue;
      }
      if (row.type === 'subject') {
        const cleaned = sanitizeSubjectList(row.subjects);
        if (cleaned.length === 0) {
          errors.push(`${i + 1} নম্বর অগ্রাধিকারে অন্তত একটি বিষয়ের নাম যোগ করুন।`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized: normalizeMeritRankSettings(input),
  };
}

/**
 * Returns the effective calculation rules for an institution.
 * When custom mode is OFF, always enforces default rules (gpa, [], roll).
 */
export function getEffectiveMeritConfig(instituteData) {
  const settings = normalizeMeritRankSettings(instituteData);
  if (!settings.meritRankCustomEnabled) {
    return {
      meritRankEnabled: settings.meritRankEnabled,
      customEnabled: false,
      basis: 'gpa',
      tiebreaks: [],
      tieMode: 'roll',
    };
  }
  return {
    meritRankEnabled: settings.meritRankEnabled,
    customEnabled: true,
    basis: settings.meritRankBasis,
    tiebreaks: settings.meritRankTiebreaks,
    tieMode: settings.meritRankTieMode,
  };
}

/**
 * Detects whether a subject record is a Hifz subject marked "NO" (excluded from
 * total marks, average percentage, GPA, and merit ranking calculations).
 */
export function isHifzExcludedSubject(subject) {
  if (!subject || typeof subject !== 'object') return false;
  const candidateKeys = ['hifz', 'hifzStatus', 'hifzValue', 'hifzInclude', 'hifzIncluded', 'isHifzCounted'];
  for (const key of candidateKeys) {
    if (Object.prototype.hasOwnProperty.call(subject, key)) {
      const val = subject[key];
      if (typeof val === 'string' && val.trim().toUpperCase() === 'NO') {
        return true;
      }
    }
  }
  return false;
}

/**
 * Normalizes a student row's subject marks into a list of entries without mutating input.
 * Supports either an array (`subjects` / `subjectResults` / `marks`) or a map (`subjectMarks`).
 */
function extractSubjectEntries(row) {
  const rawList = Array.isArray(row?.subjects)
    ? row.subjects
    : Array.isArray(row?.subjectResults)
      ? row.subjectResults
      : Array.isArray(row?.marksList)
        ? row.marksList
        : null;

  if (rawList) {
    return rawList
      .filter((s) => s && typeof s === 'object')
      .map((s) => {
        const name = s.name ?? s.subjectName ?? s.subject ?? s.title ?? '';
        const obtained = parseNumeric(s.obtained ?? s.marks ?? s.mark ?? s.total ?? s.score);
        const fullMarks = parseNumeric(s.fullMarks ?? s.totalMarks ?? s.maxMarks ?? 100);
        const gp = parseNumeric(s.gp ?? s.gpa ?? s.gradePoint);
        const gradeStr = String(s.grade ?? '').trim();
        const statusStr = String(s.status ?? '').trim().toLowerCase();
        const isAbsent =
          ABSENT_STATUSES.has(statusStr) ||
          ABSENT_GRADES.has(gradeStr.toUpperCase()) ||
          ABSENT_GRADES.has(gradeStr);
        const excluded = isHifzExcludedSubject(s);

        return {
          rawName: name,
          key: normalizeSubjectName(name),
          obtained,
          fullMarks: fullMarks !== null && fullMarks > 0 ? fullMarks : 100,
          gp,
          grade: gradeStr,
          isAbsent,
          excluded,
        };
      })
      .filter((s) => s.key.length > 0);
  }

  if (row?.subjectMarks && typeof row.subjectMarks === 'object' && !Array.isArray(row.subjectMarks)) {
    return Object.entries(row.subjectMarks)
      .map(([name, val]) => {
        if (val && typeof val === 'object') {
          const obtained = parseNumeric(val.obtained ?? val.marks ?? val.mark ?? val.total ?? val.score);
          const fullMarks = parseNumeric(val.fullMarks ?? val.totalMarks ?? val.maxMarks ?? 100);
          const gp = parseNumeric(val.gp ?? val.gpa ?? val.gradePoint);
          const gradeStr = String(val.grade ?? '').trim();
          const statusStr = String(val.status ?? '').trim().toLowerCase();
          const isAbsent =
            ABSENT_STATUSES.has(statusStr) ||
            ABSENT_GRADES.has(gradeStr.toUpperCase()) ||
            ABSENT_GRADES.has(gradeStr);
          return {
            rawName: name,
            key: normalizeSubjectName(name),
            obtained,
            fullMarks: fullMarks !== null && fullMarks > 0 ? fullMarks : 100,
            gp,
            grade: gradeStr,
            isAbsent,
            excluded: isHifzExcludedSubject(val),
          };
        }
        return {
          rawName: name,
          key: normalizeSubjectName(name),
          obtained: parseNumeric(val),
          fullMarks: 100,
          gp: null,
          grade: '',
          isAbsent: false,
          excluded: false,
        };
      })
      .filter((s) => s.key.length > 0);
  }

  return [];
}

/**
 * Computes deduplicated subject map and effective numeric metrics for a student row.
 * Excludes Hifz subjects marked "NO" from total marks, average, GPA, and subject tiebreaks.
 */
export function computeRowMetrics(row) {
  const entries = extractSubjectEntries(row);
  const subjectMap = new Map();
  let hasExcludedHifz = false;

  for (const entry of entries) {
    if (entry.excluded) {
      hasExcludedHifz = true;
      continue;
    }
    // Deduplicate by normalized subject name (avoid double-counting)
    if (!subjectMap.has(entry.key)) {
      subjectMap.set(entry.key, entry);
    }
  }

  const countedEntries = Array.from(subjectMap.values());

  let totalMarks = parseNumeric(row?.totalMarks ?? row?.total);
  let average = parseNumeric(row?.average ?? row?.averagePercentage ?? row?.percentage);
  let gpa = parseNumeric(row?.gpa ?? row?.cgpa);

  // Recalculate from counted subjects when Hifz exclusion occurred or core totals are missing
  if (countedEntries.length > 0 && (hasExcludedHifz || totalMarks === null || average === null)) {
    let obtainedSum = 0;
    let fullSum = 0;
    let validMarkCount = 0;
    let gpSum = 0;
    let gpCount = 0;

    for (const item of countedEntries) {
      if (item.obtained !== null && !item.isAbsent) {
        obtainedSum += item.obtained;
        fullSum += item.fullMarks;
        validMarkCount += 1;
      }
      if (item.gp !== null && !item.isAbsent) {
        gpSum += item.gp;
        gpCount += 1;
      }
    }

    if (hasExcludedHifz || totalMarks === null) {
      totalMarks = validMarkCount > 0 ? roundToTwo(obtainedSum) : null;
    }

    if (hasExcludedHifz || average === null) {
      if (fullSum > 0) {
        average = (obtainedSum / fullSum) * 100;
      } else if (validMarkCount > 0) {
        average = obtainedSum / validMarkCount;
      } else {
        average = null;
      }
    }

    if (hasExcludedHifz || gpa === null) {
      gpa = gpCount > 0 ? roundToTwo(gpSum / gpCount) : (hasExcludedHifz ? null : gpa);
    }
  }

  return {
    totalMarks: totalMarks !== null ? totalMarks : null,
    average: average !== null ? roundToTwo(average) : null,
    gpa: gpa !== null ? roundToTwo(gpa) : null,
    subjectMap,
    hasExcludedHifz,
  };
}

/**
 * Determines whether a student row is eligible for merit ranking.
 * Never assumes a score of 0 means absent — checks explicit status and grade fields.
 */
export function getStudentEligibility(row, metrics) {
  if (!row || typeof row !== 'object') {
    return { eligible: false, status: 'invalid', display: '-' };
  }

  const rawStatus = String(row.status ?? row.resultStatus ?? '').trim().toLowerCase();
  const rawGrade = String(row.grade ?? row.letterGrade ?? '').trim();
  const upperGrade = rawGrade.toUpperCase();

  if (
    row.isAbsent === true ||
    ABSENT_STATUSES.has(rawStatus) ||
    ABSENT_GRADES.has(rawGrade) ||
    ABSENT_GRADES.has(upperGrade)
  ) {
    return { eligible: false, status: 'absent', display: 'N/A' };
  }

  if (
    row.isFailed === true ||
    FAIL_STATUSES.has(rawStatus) ||
    upperGrade === 'F'
  ) {
    return { eligible: false, status: 'failed', display: '-' };
  }

  if (row.isValid === false || INVALID_STATUSES.has(rawStatus)) {
    return { eligible: false, status: 'invalid', display: '-' };
  }

  // Must have at least one finite score metric to be ranked
  const hasAnyScore =
    metrics.totalMarks !== null || metrics.average !== null || metrics.gpa !== null;
  if (!hasAnyScore) {
    return { eligible: false, status: 'invalid', display: '-' };
  }

  return { eligible: true, status: 'passed', display: null };
}

function compareDescNullable(a, b) {
  const aValid = a !== null && Number.isFinite(a);
  const bValid = b !== null && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (aValid && !bValid) return -1;
  if (!aValid && bValid) return 1;
  if (a === b) return 0;
  return b > a ? 1 : -1;
}

function getMetricValue(metrics, key) {
  if (key === 'average') return metrics.average;
  if (key === 'totalMarks') return metrics.totalMarks;
  return metrics.gpa;
}

function getDefaultSecondaryKey(basis) {
  if (basis === 'gpa') return 'totalMarks';
  return 'gpa';
}

function getValidSubjectMark(metrics, normalizedSubjectKey) {
  const entry = metrics.subjectMap.get(normalizedSubjectKey);
  if (!entry || entry.excluded || entry.isAbsent || entry.obtained === null) {
    return null;
  }
  return entry.obtained;
}

/**
 * Compares two eligible students using configured score keys ONLY
 * (never roll number — roll number is evaluated strictly afterward when tieMode === 'roll').
 */
function compareByScoreKeys(a, b, basis, tiebreaks) {
  // 1. Primary ranking key
  const primaryDiff = compareDescNullable(
    getMetricValue(a.metrics, basis),
    getMetricValue(b.metrics, basis),
  );
  if (primaryDiff !== 0) return primaryDiff;

  // 2. Custom tie-break rules (if provided)
  if (tiebreaks.length > 0) {
    for (const rule of tiebreaks) {
      if (rule.type === 'average' || rule.type === 'totalMarks') {
        const diff = compareDescNullable(
          getMetricValue(a.metrics, rule.type),
          getMetricValue(b.metrics, rule.type),
        );
        if (diff !== 0) return diff;
      } else if (rule.type === 'subject') {
        for (const subjectName of rule.subjects) {
          const subjectKey = normalizeSubjectName(subjectName);
          const aMark = getValidSubjectMark(a.metrics, subjectKey);
          const bMark = getValidSubjectMark(b.metrics, subjectKey);
          const diff = compareDescNullable(aMark, bMark);
          if (diff !== 0) return diff;
        }
      }
    }
    return 0;
  }

  // 3. Default secondary key when tie-break list is empty
  const secondaryKey = getDefaultSecondaryKey(basis);
  return compareDescNullable(
    getMetricValue(a.metrics, secondaryKey),
    getMetricValue(b.metrics, secondaryKey),
  );
}

/**
 * Compares roll numbers numerically ascending with deterministic fallback.
 */
function compareByRollAsc(a, b) {
  const aValid = a.roll !== null;
  const bValid = b.roll !== null;
  if (aValid && bValid && a.roll !== b.roll) {
    return a.roll - b.roll;
  }
  if (aValid && !bValid) return -1;
  if (!aValid && bValid) return 1;

  const idDiff = String(a.studentId ?? '').localeCompare(String(b.studentId ?? ''), 'en');
  if (idDiff !== 0) return idDiff;
  return a.originalIndex - b.originalIndex;
}

/**
 * Common Merit Rank Calculation Function.
 *
 * @param {Array<Object>} rows - Complete result group for one institution, session, class & exam.
 * @param {'average'|'totalMarks'|'gpa'} [basis='gpa'] - Primary ranking key.
 * @param {Array<{type: string, subjects?: string[]}>} [tiebreaks=[]] - Ordered secondary rules.
 * @param {'same'|'roll'} [tieMode='roll'] - Final tie rule.
 * @returns {Array<{studentId: string|null, roll: number|null, meritRank: number|null, eligible: boolean, status: string, display: string|number, metrics: {totalMarks: number|null, average: number|null, gpa: number|null}}>}
 */
export function computeMeritRanks(rows, basis = 'gpa', tiebreaks = [], tieMode = 'roll') {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const safeBasis = VALID_BASES.includes(basis) ? basis : 'gpa';
  const safeTiebreaks = normalizeTiebreaks(tiebreaks);
  const safeTieMode = VALID_TIE_MODES.includes(tieMode) ? tieMode : 'roll';

  const prepared = rows.map((row, index) => {
    const metrics = computeRowMetrics(row);
    const eligibility = getStudentEligibility(row, metrics);
    const roll = parseRoll(row?.roll ?? row?.rollNo ?? row?.rollNumber);
    const studentId =
      row?.studentId !== undefined && row?.studentId !== null
        ? String(row.studentId)
        : row?.id !== undefined && row?.id !== null
          ? String(row.id)
          : null;

    return {
      studentId,
      roll,
      originalIndex: index,
      metrics,
      eligible: eligibility.eligible,
      status: eligibility.status,
      display: eligibility.display,
      meritRank: null,
    };
  });

  const eligibleItems = prepared.filter((item) => item.eligible);

  // Sort eligible students by configured score keys, then roll ascending for deterministic order
  eligibleItems.sort((a, b) => {
    const scoreDiff = compareByScoreKeys(a, b, safeBasis, safeTiebreaks);
    if (scoreDiff !== 0) return scoreDiff;
    return compareByRollAsc(a, b);
  });

  if (safeTieMode === 'same') {
    // Dense ranking: tied students on ALL score keys receive the same rank (e.g., 1, 2, 2, 3)
    let currentRank = 0;
    for (let i = 0; i < eligibleItems.length; i += 1) {
      const item = eligibleItems[i];
      if (i === 0) {
        currentRank = 1;
      } else {
        const prev = eligibleItems[i - 1];
        const scoreDiff = compareByScoreKeys(prev, item, safeBasis, safeTiebreaks);
        if (scoreDiff !== 0) {
          currentRank += 1;
        }
      }
      item.meritRank = currentRank;
      item.display = currentRank;
    }
  } else {
    // Roll mode: distinct sequential ranks broken by ascending numeric roll (e.g., 1, 2, 3, 4)
    for (let i = 0; i < eligibleItems.length; i += 1) {
      const rank = i + 1;
      eligibleItems[i].meritRank = rank;
      eligibleItems[i].display = rank;
    }
  }

  return prepared.map((item) => ({
    studentId: item.studentId,
    roll: item.roll,
    meritRank: item.meritRank,
    eligible: item.eligible,
    status: item.status,
    display: item.display,
    metrics: {
      totalMarks: item.metrics.totalMarks,
      average: item.metrics.average,
      gpa: item.metrics.gpa,
    },
  }));
}

/**
 * Formats a computed merit rank entry for display or export.
 * Returns null when merit ranking is disabled for the institution.
 */
export function formatMeritRankDisplay(rankEntry, meritRankEnabled = true) {
  if (meritRankEnabled === false) return null;
  if (!rankEntry) return '-';
  if (rankEntry.eligible && rankEntry.meritRank !== null) {
    return rankEntry.meritRank;
  }
  if (rankEntry.status === 'absent') return 'N/A';
  return '-';
}
