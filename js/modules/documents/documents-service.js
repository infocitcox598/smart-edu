/**
 * Smart Edu — Documents & Academic Transcript Service
 * Pure helper functions for building A4 Official Academic Transcript data
 * (matching the Bangladesh Board double-framed transcript format) plus
 * the roadmap catalog of future document generators.
 */

import { roundToTwo } from '../results/merit-rank-engine.js';
import { STANDARD_GRADING_SCALE } from '../grading/grading-service.js';

export const PLANNED_DOCUMENT_MODULES = Object.freeze([
  {
    id: 'admit-card',
    iconName: 'clipboardList',
    titleBn: 'পরীক্ষার প্রবেশপত্র',
    titleEn: 'Exam Admit Card',
    descBn: 'ছবি, রোল ও পরীক্ষার সময়সূচিসহ A4 প্রবেশপত্র।',
    descEn: 'Printable A4 admit cards with roll and schedule.',
  },
  {
    id: 'seat-plan',
    iconName: 'layers',
    titleBn: 'সিট প্ল্যান ও উপস্থিতি শিট',
    titleEn: 'Seat Plan & Attendance',
    descBn: 'কক্ষভিত্তিক রোল সিট প্ল্যান ও স্বাক্ষর উপস্থিতি শিট।',
    descEn: 'Room-wise seat labels and exam attendance sheets.',
  },
  {
    id: 'testimonial',
    iconName: 'award',
    titleBn: 'প্রশংসাপত্র / প্রত্যয়নপত্র',
    titleEn: 'Testimonial / Certificate',
    descBn: 'শিক্ষার্থীর নাম, ফলাফল ও প্রধানের স্বাক্ষরসহ প্রশংসাপত্র।',
    descEn: 'Official student testimonial and study certificate.',
  },
  {
    id: 'transfer-cert',
    iconName: 'fileText',
    titleBn: 'ছাড়পত্র (TC)',
    titleEn: 'Transfer Certificate (TC)',
    descBn: 'প্রতিষ্ঠান পরিবর্তনের জন্য আনুষ্ঠানিক ছাড়পত্র।',
    descEn: 'Standard transfer certificate for departing students.',
  },
  {
    id: 'character-cert',
    iconName: 'shield',
    titleBn: 'চারিত্রিক সনদ',
    titleEn: 'Character Certificate',
    descBn: 'প্রধান শিক্ষকের স্বাক্ষরযুক্ত চারিত্রিক সনদপত্র।',
    descEn: 'Conduct and character certificate generator.',
  },
  {
    id: 'id-card',
    iconName: 'users',
    titleBn: 'শিক্ষার্থী পরিচয়পত্র',
    titleEn: 'Student ID Card',
    descBn: 'ছবি, রোল, রক্তের গ্রুপ ও জরুরি নম্বরসহ আইডি কার্ড।',
    descEn: 'Printable front/back student ID cards.',
  },
]);

/**
 * Formats a grade point cleanly like the board transcript: 5 -> "5", 3.5 -> "3.5", 4 -> "4", 0 -> "0".
 */
export function formatCompactGp(gp) {
  const num = Number(gp);
  if (!Number.isFinite(num)) return '-';
  if (Math.abs(num - Math.round(num)) < 0.001) return String(Math.round(num));
  return String(roundToTwo(num));
}

/**
 * Builds normalized rows for the top-right Grading Scale table (Letter Grade | Class Interval | Grade Point).
 */
export function buildGradingLegendRows(gradingSystem = null) {
  const scale = Array.isArray(gradingSystem?.scale) && gradingSystem.scale.length > 0
    ? gradingSystem.scale
    : STANDARD_GRADING_SCALE;

  return [...scale]
    .sort((a, b) => Number(b.min) - Number(a.min))
    .map((row) => {
      const minNum = Number(row.min);
      const maxNum = Number(row.max);
      const minStr = minNum === 0 ? '00' : String(minNum);
      return {
        grade: row.grade || '',
        interval: `${minStr}-${maxNum}`,
        gp: formatCompactGp(row.gp),
      };
    });
}

/**
 * Builds complete Academic Transcript view model for a student result row,
 * accurately separating main subjects and additional (4th/optional) subjects.
 */
export function buildTranscriptModel({
  row,
  examSubjects = [],
  masterSubjects = [],
  gradingSystem = null,
}) {
  const maxGpa = Number(gradingSystem?.maxGpa) > 0 ? Number(gradingSystem.maxGpa) : 5.0;
  const esubById = new Map(examSubjects.map((e) => [e.id, e]));
  const masterById = new Map(masterSubjects.map((s) => [s.id, s]));

  const mainSubjects = [];
  const additionalSubjects = [];
  const excludedSubjects = [];

  for (const sr of row?.subjects || []) {
    const esub = esubById.get(sr.examSubjectId) || null;
    const master = masterById.get(sr.subjectId || esub?.subjectId) || null;
    const typeRaw = String(esub?.subjectType || master?.subjectType || '').toLowerCase();
    const isOptional = typeRaw === 'optional' || typeRaw === 'additional' || typeRaw === '4th';

    const item = {
      ...sr,
      nameBn: master?.nameBn || sr.name || '',
      nameEn: master?.nameEn || sr.name || '',
      isOptional,
      gpFormatted: sr.gp !== null && sr.gp !== undefined ? formatCompactGp(sr.gp) : '-',
    };

    if (sr.excluded || sr.status === 'exempt') {
      excludedSubjects.push(item);
    } else if (isOptional) {
      additionalSubjects.push(item);
    } else {
      mainSubjects.push(item);
    }
  }

  // Compute main-subject GPA (without additional subject) and bonus points above 2.0
  let mainGpSum = 0;
  let mainCounted = 0;
  let mainFailed = false;

  for (const s of mainSubjects) {
    if (s.status === 'pending' || s.status === 'exempt') continue;
    mainCounted += 1;
    if (s.status === 'absent' || !s.passed) {
      mainFailed = true;
    } else {
      mainGpSum += Number(s.gp) || 0;
    }
  }

  const hasAdditional = additionalSubjects.length > 0;
  let gpaWithoutAdditional = null;
  let additionalBonus = 0;
  let finalGpa = row?.gpa ?? null;

  if (mainCounted > 0) {
    if (mainFailed) {
      gpaWithoutAdditional = 0;
      if (hasAdditional) finalGpa = 0;
    } else {
      gpaWithoutAdditional = Math.min(maxGpa, roundToTwo(mainGpSum / mainCounted));
      if (hasAdditional) {
        for (const a of additionalSubjects) {
          if (a.status === 'pending' || a.status === 'exempt' || a.status === 'absent') continue;
          const bonus = Math.max(0, roundToTwo((Number(a.gp) || 0) - 2));
          additionalBonus = roundToTwo(additionalBonus + bonus);
        }
        finalGpa = Math.min(maxGpa, roundToTwo((mainGpSum + additionalBonus) / mainCounted));
      } else {
        finalGpa = row?.gpa !== null && row?.gpa !== undefined ? row.gpa : gpaWithoutAdditional;
      }
    }
  }

  // Assign continuous serial numbers like the attached board transcript
  let sl = 1;
  const numberedMain = mainSubjects.map((s) => ({ ...s, sl: sl++ }));
  const numberedAdditional = additionalSubjects.map((s) => ({ ...s, sl: sl++ }));
  const numberedExcluded = excludedSubjects.map((s) => ({ ...s, sl: sl++ }));

  return {
    mainSubjects: numberedMain,
    additionalSubjects: numberedAdditional,
    excludedSubjects: numberedExcluded,
    hasAdditional,
    gpaWithoutAdditional,
    additionalBonus,
    finalGpa,
    gpaWithoutAdditionalText: gpaWithoutAdditional !== null ? Number(gpaWithoutAdditional).toFixed(2) : '—',
    additionalBonusText: additionalBonus > 0 ? Number(additionalBonus).toFixed(1) : '0.0',
    finalGpaText: finalGpa !== null && finalGpa !== undefined ? Number(finalGpa).toFixed(2) : '—',
    gradingLegend: buildGradingLegendRows(gradingSystem),
  };
}

/**
 * Generates a safe downloadable filename for a student's PDF marksheet.
 */
export function buildMarksheetFileName({ roll = '', studentName = '', examName = '' } = {}) {
  const safePart = (v) =>
    String(v ?? '')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 36);
  const parts = ['marksheet', roll ? `roll-${safePart(roll)}` : '', safePart(studentName) || safePart(examName)].filter(Boolean);
  return `${parts.join('_') || 'student-marksheet'}.pdf`;
}

/**
 * Formats publication date neatly (e.g. "7 November 2026." matching reference template).
 */
export function formatTranscriptDate(isoOrDate, lang = 'en') {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return String(isoOrDate || '');
  if (lang === 'bn') {
    return d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  const day = d.getDate();
  const month = d.toLocaleString('en-US', { month: 'long' });
  const year = d.getFullYear();
  return `${day} ${month} ${year}.`;
}

export const TRANSCRIPT_THEMES = Object.freeze({
  teal: {
    id: 'teal',
    labelBn: 'বোর্ড টিল',
    labelEn: 'Board Teal',
    frame: '#2B6E82',
    frameOuter: '#1A4E5E',
    accent: '#154C79',
    soft: '#F0F6F8',
    gold: '#B8943F',
  },
  navy: {
    id: 'navy',
    labelBn: 'রয়্যাল নেভি',
    labelEn: 'Royal Navy',
    frame: '#1E3A5F',
    frameOuter: '#142B4F',
    accent: '#142B4F',
    soft: '#F1F5FA',
    gold: '#C59D3B',
  },
  emerald: {
    id: 'emerald',
    labelBn: 'এমেরাল্ড সবুজ',
    labelEn: 'Emerald',
    frame: '#1F6B4A',
    frameOuter: '#14532D',
    accent: '#14532D',
    soft: '#F0F7F3',
    gold: '#B8943F',
  },
  gold: {
    id: 'gold',
    labelBn: 'ক্লাসিক গোল্ড',
    labelEn: 'Classic Gold',
    frame: '#8A6721',
    frameOuter: '#5E4412',
    accent: '#5E4412',
    soft: '#FAF6EC',
    gold: '#B8943F',
  },
});

export const DEFAULT_TRANSCRIPT_OPTS = Object.freeze({
  transcriptLang: 'en', // 'en' | 'bn'
  theme: 'teal',
  topHeading: '',
  subHeading: 'BANGLADESH',
  centreName: '',
  studentType: 'Regular',
  pubDate: '',
  showInstitution: false,
  showCentre: false,
  showRegistration: false,
  showSerial: true,
  showGradingScale: true,
  showMarks: false,
  showMerit: true,
  showWatermark: true,
  signLeft: 'Written by',
  signMid: 'Compared by',
  signRight: 'Controller of Examinations',
});

export function normalizeTranscriptOpts(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const themeId = TRANSCRIPT_THEMES[src.theme] ? src.theme : DEFAULT_TRANSCRIPT_OPTS.theme;
  return {
    ...DEFAULT_TRANSCRIPT_OPTS,
    ...src,
    transcriptLang: src.transcriptLang === 'bn' ? 'bn' : 'en',
    theme: themeId,
    showInstitution: Boolean(src.showInstitution),
    showCentre: Boolean(src.showCentre),
    showRegistration: Boolean(src.showRegistration),
    showSerial: src.showSerial !== false,
    showGradingScale: src.showGradingScale !== false,
    showMarks: Boolean(src.showMarks),
    showMerit: src.showMerit !== false,
    showWatermark: src.showWatermark !== false,
  };
}

