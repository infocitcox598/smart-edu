/**
 * Smart Edu — Marks Excel Import / Template Service (Pure Logic)
 * Builds 2D sheet arrays for Excel templates (Subject-wise & Class Matrix)
 * and parses/validates uploaded 2D sheet rows into draft mark entries.
 *
 * Kept free of DOM and bundler imports so Node unit tests can run directly.
 */

import { normalizeDigits, parseRoll } from '../results/merit-rank-engine.js';
import {
  hasComponentMarks,
  getActiveComponents,
  evaluateMarkEntry,
  evaluateMatrixCell,
  parseMatrixCellInput,
  formatMatrixCellValue,
} from './marks-service.js';

/**
 * Normalizes a header cell label for forgiving matching across Bengali/English templates.
 * Strips parenthetical metadata like "(100)", "(Written - 70)", and "· বাদ" / "· Excl" suffixes.
 */
export function normalizeHeaderLabel(value) {
  return normalizeDigits(String(value ?? ''))
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/·\s*(বাদ|excl\.?|excluded)/gi, ' ')
    .replace(/[_/\\:,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Produces a normalized roll lookup key so "01", "1", "০১", and 1 all match identically.
 */
export function normalizeRollKey(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const num = parseRoll(raw);
  if (num !== null) return `num:${num}`;
  return `txt:${normalizeDigits(raw).toLowerCase().replace(/\s+/g, '')}`;
}

/**
 * Sanitizes an Excel worksheet tab name (max 31 chars, no invalid Excel symbols).
 */
export function sanitizeSheetName(name, fallback = 'Marks') {
  const cleaned = String(name ?? '')
    .replace(/[\\/?*[\]:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

/**
 * Generates an ASCII-safe downloadable .xlsx filename so Android/iOS browsers
 * and WebViews never reject non-ASCII download attributes.
 */
export function buildMarksExcelFileName({ examName = '', label = '', mode = 'subject' } = {}) {
  const safeAscii = (v) =>
    String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
  const parts = ['smart-edu-marks', mode === 'student' ? 'class' : 'subject', safeAscii(examName), safeAscii(label)].filter(Boolean);
  return `${parts.join('-') || 'smart-edu-marks'}.xlsx`;
}

/**
 * Converts a 2D array (AOA) into an Excel-friendly UTF-8 CSV string with BOM.
 */
export function aoaToCsvUtf8Bom(aoa = []) {
  const esc = (cell) => {
    const str = String(cell ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return '\uFEFF' + aoa.map((row) => (Array.isArray(row) ? row.map(esc).join(',') : '')).join('\r\n');
}

function makeUniqueSheetName(desired, usedNames, fallback = 'Marks') {
  const base = sanitizeSheetName(desired, fallback);
  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }
  const alt = sanitizeSheetName(`${base.slice(0, 28)} 2`, `${fallback} 2`);
  usedNames.add(alt.toLowerCase());
  return alt;
}

function buildStudentRollMap(students) {
  const map = new Map();
  for (const stu of students || []) {
    const key = normalizeRollKey(stu.roll);
    if (key && !map.has(key)) {
      map.set(key, stu);
    }
  }
  return map;
}

function formatCellValueForExcel(val) {
  if (val === null || val === undefined) return '';
  return val;
}

function buildInstructionsSheetAoa({ lang = 'bn', noLabel = 'নাই', mode = 'subject', examName = '', subjectName = '' }) {
  if (lang === 'bn') {
    return [
      ['Smart Edu — Excel নম্বর এন্ট্রি নির্দেশনা'],
      ['পরীক্ষা', examName || '—'],
      ...(mode === 'subject' ? [['বিষয়', subjectName || '—']] : []),
      [],
      ['নিয়ম', 'বিস্তারিত'],
      ['রোল নম্বর (Roll)', 'প্রথম কলামের রোল নম্বর পরিবর্তন করবেন না। বাংলা (০১, ২) বা ইংরেজি (01, 2) উভয় সংখ্যাই গ্রহণযোগ্য।'],
      ['প্রাপ্ত নম্বর', 'পূর্ণমানের মধ্যে বাংলা বা ইংরেজি সংখ্যা লিখুন (দশমিক গ্রহণযোগ্য, যেমন: 78.5 বা ৭৮.৫)।'],
      ['অনুপস্থিত (Ab)', 'শিক্ষার্থী অনুপস্থিত থাকলে নম্বরের ঘরে বা অবস্থা কলামে Ab (বা A / অনু.) লিখুন।'],
      [`বাদ / প্রযোজ্য নয় (No)`, `কোনো বিষয় বাদ দিতে No (বা নাই / না / E) লিখুন। ফলাফল ও মার্কশিটে "${noLabel}" দেখাবে এবং এটি বাদ দিয়ে বাকিগুলোর ফলাফল হবে।`],
      ['ফাঁকা ঘর', 'ইমপোর্ট করার সময় ফাঁকা ঘর আগের নম্বর অপরিবর্তিত রাখবে (যদি না আপনি মুছার অপশন নির্বাচন করেন)।'],
      ['সংরক্ষণ', 'ফাইল আপলোড করার পর প্রিভিউ দেখে নিশ্চিত হয়ে সংরক্ষণ করুন।'],
    ];
  }
  return [
    ['Smart Edu — Excel Marks Import Instructions'],
    ['Examination', examName || '—'],
    ...(mode === 'subject' ? [['Subject', subjectName || '—']] : []),
    [],
    ['Rule', 'Details'],
    ['Roll Number', 'Keep Roll numbers unchanged in the first column. Both English (01, 2) and Bengali (০১, ২) digits work.'],
    ['Marks', 'Enter numeric marks within full marks (decimals like 78.5 allowed).'],
    ['Absent (Ab)', 'Enter Ab (or A / অনু.) in the marks or status cell for absent students.'],
    ['Exempt / Exclude (No)', `Enter No (or নাই / E) to exclude that subject. Displays as "${noLabel}" and calculates result from remaining subjects.`],
    ['Blank Cells', 'Blank cells keep existing marks unchanged by default during import.'],
    ['Saving', 'Review the import preview before applying or saving marks.'],
  ];
}

/**
 * Builds workbook sheets (AOA arrays) for a Subject-wise Excel template.
 * Pre-fills current students & existing marks (or 3 illustrative example rows if empty).
 */
export function buildSubjectTemplateSheets({
  exam,
  examSubject,
  students = [],
  existingMarkMap = new Map(),
  lang = 'bn',
  noLabel = '',
}) {
  const useComponents = hasComponentMarks(examSubject);
  const components = useComponents ? getActiveComponents(examSubject) : [];
  const effectiveNoLabel = String(noLabel || '').trim() || (lang === 'bn' ? 'নাই' : 'N/A');

  const header = [
    lang === 'bn' ? 'রোল (Roll)' : 'Roll',
    lang === 'bn' ? 'শিক্ষার্থীর নাম (Student Name)' : 'Student Name',
  ];

  if (useComponents) {
    for (const c of components) {
      header.push(lang === 'bn' ? `${c.bn} (${c.max})` : `${c.en} (${c.max})`);
    }
  } else {
    header.push(
      lang === 'bn'
        ? `প্রাপ্ত নম্বর (Marks - ${examSubject?.fullMarks ?? 100})`
        : `Marks (${examSubject?.fullMarks ?? 100})`,
    );
  }
  header.push(lang === 'bn' ? 'অবস্থা (Ab/No)' : 'Status (Ab/No)');

  const rows = [header];
  const colWidths = [{ wch: 12 }, { wch: 28 }, ...components.map(() => ({ wch: 16 })), ...(useComponents ? [] : [{ wch: 20 }]), { wch: 15 }];

  if (students.length > 0) {
    for (const stu of students) {
      const rec = existingMarkMap.get(stu.id) || null;
      const stuName = lang === 'bn' ? (stu.nameBn || stu.name || stu.nameEn || '') : (stu.nameEn || stu.name || stu.nameBn || '');
      const statusCell = rec?.status === 'absent' ? 'Ab' : rec?.status === 'exempt' ? 'No' : '';
      const row = [String(stu.roll ?? ''), stuName];

      if (useComponents) {
        for (const c of components) {
          row.push(rec?.status === 'present' ? formatCellValueForExcel(rec[c.key]) : '');
        }
      } else {
        row.push(rec?.status === 'present' ? formatCellValueForExcel(rec.total) : '');
      }
      row.push(statusCell);
      rows.push(row);
    }
  } else {
    // Helpful sample rows when no students have been added yet
    const sampleMark = Math.min(85, Number(examSubject?.fullMarks) || 100);
    if (useComponents) {
      rows.push(['1', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ১' : 'Sample Student 1', ...components.map((c) => Math.round(c.max * 0.8)), '']);
      rows.push(['2', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ২' : 'Sample Student 2', ...components.map(() => ''), 'Ab']);
      rows.push(['3', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ৩' : 'Sample Student 3', ...components.map(() => ''), 'No']);
    } else {
      rows.push(['1', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ১' : 'Sample Student 1', sampleMark, '']);
      rows.push(['2', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ২' : 'Sample Student 2', '', 'Ab']);
      rows.push(['3', lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ৩' : 'Sample Student 3', '', 'No']);
    }
  }

  const instructionsRows = buildInstructionsSheetAoa({
    lang,
    noLabel: effectiveNoLabel,
    mode: 'subject',
    examName: lang === 'bn' ? (exam?.nameBn || exam?.nameEn || '') : (exam?.nameEn || exam?.nameBn || ''),
    subjectName: examSubject?.subjectName || '',
  });

  const usedSheetNames = new Set();
  const mainSheetName = makeUniqueSheetName(examSubject?.subjectName || 'Marks', usedSheetNames, 'Marks');
  const infoSheetName = makeUniqueSheetName(lang === 'bn' ? 'নির্দেশনা' : 'Instructions', usedSheetNames, 'Instructions');

  return {
    filename: buildMarksExcelFileName({
      examName: exam?.nameEn || exam?.nameBn || '',
      label: examSubject?.subjectCode || examSubject?.subjectName || '',
      mode: 'subject',
    }),
    sheets: [
      {
        name: mainSheetName,
        aoa: rows,
        cols: colWidths,
      },
      {
        name: infoSheetName,
        aoa: instructionsRows,
        cols: [{ wch: 24 }, { wch: 68 }],
      },
    ],
  };
}

/**
 * Builds workbook sheets (AOA arrays) for a Student-wise Class Matrix Excel template.
 * One column per exam subject, pre-filled with current students and saved matrix marks.
 */
export function buildMatrixTemplateSheets({
  exam,
  classLabel = '',
  examSubjects = [],
  students = [],
  existingMatrixMap = new Map(),
  lang = 'bn',
  noLabel = '',
}) {
  const effectiveNoLabel = String(noLabel || '').trim() || (lang === 'bn' ? 'নাই' : 'N/A');

  const header = [
    lang === 'bn' ? 'রোল (Roll)' : 'Roll',
    lang === 'bn' ? 'শিক্ষার্থীর নাম (Student Name)' : 'Student Name',
    ...examSubjects.map((esub) => {
      const full = esub.fullMarks ?? 100;
      const excl = String(esub.hifz || '').toUpperCase() === 'NO' ? (lang === 'bn' ? ' · বাদ' : ' · Excl') : '';
      return `${esub.subjectName || esub.subjectCode || 'Subject'} (${full}${excl})`;
    }),
  ];

  const rows = [header];
  const colWidths = [{ wch: 12 }, { wch: 28 }, ...examSubjects.map(() => ({ wch: 18 }))];

  if (students.length > 0) {
    for (const stu of students) {
      const stuName = lang === 'bn' ? (stu.nameBn || stu.name || stu.nameEn || '') : (stu.nameEn || stu.name || stu.nameBn || '');
      const row = [String(stu.roll ?? ''), stuName];
      for (const esub of examSubjects) {
        const rec = existingMatrixMap.get(`${stu.id}::${esub.id}`) || null;
        const formatted = formatMatrixCellValue(rec);
        row.push(rec?.status === 'present' && rec.total !== null && rec.total !== undefined ? rec.total : formatted);
      }
      rows.push(row);
    }
  } else {
    rows.push([
      '1',
      lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ১' : 'Sample Student 1',
      ...examSubjects.map((esub) => Math.min(80, Number(esub.fullMarks) || 100)),
    ]);
    rows.push([
      '2',
      lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ২' : 'Sample Student 2',
      ...examSubjects.map((_, i) => (i === 0 ? 'Ab' : Math.min(72, Number(examSubjects[i].fullMarks) || 100))),
    ]);
    rows.push([
      '3',
      lang === 'bn' ? 'উদাহরণ শিক্ষার্থী ৩' : 'Sample Student 3',
      ...examSubjects.map((_, i) => (i === examSubjects.length - 1 ? 'No' : Math.min(75, Number(examSubjects[i].fullMarks) || 100))),
    ]);
  }

  const instructionsRows = buildInstructionsSheetAoa({
    lang,
    noLabel: effectiveNoLabel,
    mode: 'student',
    examName: lang === 'bn' ? (exam?.nameBn || exam?.nameEn || '') : (exam?.nameEn || exam?.nameBn || ''),
  });

  const usedSheetNames = new Set();
  const mainSheetName = makeUniqueSheetName(classLabel || 'Class Marks', usedSheetNames, 'Class Marks');
  const infoSheetName = makeUniqueSheetName(lang === 'bn' ? 'নির্দেশনা' : 'Instructions', usedSheetNames, 'Instructions');

  return {
    filename: buildMarksExcelFileName({
      examName: exam?.nameEn || exam?.nameBn || '',
      label: classLabel,
      mode: 'student',
    }),
    sheets: [
      {
        name: mainSheetName,
        aoa: rows,
        cols: colWidths,
      },
      {
        name: infoSheetName,
        aoa: instructionsRows,
        cols: [{ wch: 24 }, { wch: 68 }],
      },
    ],
  };
}

function findHeaderCol(normHeaders, patterns) {
  for (const pat of patterns) {
    const idx = normHeaders.findIndex((h) => h === pat);
    if (idx !== -1) return idx;
  }
  for (const pat of patterns) {
    const idx = normHeaders.findIndex((h) => h.includes(pat));
    if (idx !== -1) return idx;
  }
  return -1;
}

function isRowEmpty(row) {
  return !Array.isArray(row) || row.every((cell) => String(cell ?? '').trim() === '');
}

function resolveStatusFromToken(raw) {
  const parsed = parseMatrixCellInput(raw);
  if (parsed.token === 'absent') return 'absent';
  if (parsed.token === 'exempt') return 'exempt';
  return null;
}

/**
 * Parses a 2D array (AOA) uploaded for Subject-wise marks entry.
 * Returns a detailed preview result containing matched rows, validation errors,
 * unmatched rolls, and duplicate roll warnings.
 */
export function parseSubjectImportAoa({
  aoa = [],
  examSubject,
  students = [],
  gradingSystem = null,
}) {
  const nonEmptyRows = aoa.filter((r) => !isRowEmpty(r));
  if (nonEmptyRows.length < 2) {
    return {
      ok: false,
      errorBn: 'Excel ফাইলে হেডারসহ অন্তত একটি শিক্ষার্থীর সারি থাকতে হবে।',
      errorEn: 'The Excel sheet must contain a header row and at least one student row.',
      rows: [],
      stats: { total: 0, valid: 0, absent: 0, exempt: 0, invalid: 0, unmatched: 0, blank: 0, duplicates: 0 },
      unmatchedRolls: [],
      duplicateRolls: [],
    };
  }

  const header = nonEmptyRows[0];
  const normHeaders = header.map(normalizeHeaderLabel);
  const rollMap = buildStudentRollMap(students);

  const rollCol = findHeaderCol(normHeaders, ['roll', 'রোল', 'roll no', 'রোল নম্বর', 'রোল নং']);
  const effectiveRollCol = rollCol !== -1 ? rollCol : 0;

  const statusCol = findHeaderCol(normHeaders, ['status', 'অবস্থা', 'attendance', 'উপস্থিতি']);
  const writtenCol = findHeaderCol(normHeaders, ['written', 'লিখিত', 'cq', 'সৃজনশীল', 'theory', 'তাত্ত্বিক']);
  const mcqCol = findHeaderCol(normHeaders, ['mcq', 'বহুনির্বাচনী', 'নৈর্ব্যক্তিক', 'objective']);
  const practicalCol = findHeaderCol(normHeaders, ['practical', 'ব্যবহারিক', 'prac']);
  const marksCol = findHeaderCol(normHeaders, [
    'marks',
    'প্রাপ্ত নম্বর',
    'মোট নম্বর',
    'নম্বর',
    'obtained',
    'total',
    'score',
    'mark',
  ]);

  const useComponents = hasComponentMarks(examSubject);
  const components = useComponents ? getActiveComponents(examSubject) : [];
  const hasAnyComponentCol = writtenCol !== -1 || mcqCol !== -1 || practicalCol !== -1;

  // Fallback column indices when user uploads simple headerless/minimal table
  const resolvedMarksCol = marksCol !== -1 ? marksCol : (normHeaders.length >= 3 ? 2 : 1);

  const compColMap = {
    written: writtenCol,
    mcq: mcqCol,
    practical: practicalCol,
  };

  if (useComponents && !hasAnyComponentCol && marksCol === -1) {
    // Allow positional component mapping if column count matches template
    components.forEach((c, idx) => {
      if (2 + idx < header.length) compColMap[c.key] = 2 + idx;
    });
  }

  const seenRollKeys = new Set();
  const duplicateRolls = [];
  const unmatchedRolls = [];
  const rows = [];

  const stats = {
    total: 0,
    valid: 0,
    absent: 0,
    exempt: 0,
    invalid: 0,
    unmatched: 0,
    blank: 0,
    duplicates: 0,
  };

  for (let i = 1; i < nonEmptyRows.length; i += 1) {
    const r = nonEmptyRows[i];
    const rawRoll = String(r[effectiveRollCol] ?? '').trim();
    if (!rawRoll) continue;

    stats.total += 1;
    const rollKey = normalizeRollKey(rawRoll);
    if (seenRollKeys.has(rollKey)) {
      duplicateRolls.push(rawRoll);
      stats.duplicates += 1;
    } else {
      seenRollKeys.add(rollKey);
    }

    const student = rollMap.get(rollKey);
    if (!student) {
      unmatchedRolls.push(rawRoll);
      stats.unmatched += 1;
      rows.push({
        rowIndex: i + 1,
        rawRoll,
        student: null,
        status: 'unmatched',
        draft: null,
        evaluation: null,
        displayInput: '—',
      });
      continue;
    }

    // Check explicit status column first
    let explicitStatus = statusCol !== -1 ? resolveStatusFromToken(r[statusCol]) : null;

    // Also allow typing "Ab" / "No" inside the marks/component cell itself
    if (!explicitStatus && !useComponents) {
      explicitStatus = resolveStatusFromToken(r[resolvedMarksCol]);
    } else if (!explicitStatus && useComponents && hasAnyComponentCol) {
      const firstCompVal = components.map((c) => r[compColMap[c.key]]).find((v) => String(v ?? '').trim() !== '');
      explicitStatus = firstCompVal !== undefined ? resolveStatusFromToken(firstCompVal) : null;
    }

    let draft;
    let displayInput = '';
    if (explicitStatus) {
      draft = { status: explicitStatus, written: '', mcq: '', practical: '', directTotal: '' };
      displayInput = explicitStatus === 'absent' ? 'Ab' : 'No';
    } else if (useComponents && hasAnyComponentCol) {
      draft = {
        status: 'present',
        written: compColMap.written !== -1 ? String(r[compColMap.written] ?? '').trim() : '',
        mcq: compColMap.mcq !== -1 ? String(r[compColMap.mcq] ?? '').trim() : '',
        practical: compColMap.practical !== -1 ? String(r[compColMap.practical] ?? '').trim() : '',
        directTotal: '',
      };
      displayInput = components
        .map((c) => (draft[c.key] !== '' ? `${c.en}:${draft[c.key]}` : ''))
        .filter(Boolean)
        .join(', ');
    } else if (useComponents && !hasAnyComponentCol && compColMap[components[0]?.key] !== -1 && marksCol === -1) {
      draft = {
        status: 'present',
        written: compColMap.written !== -1 ? String(r[compColMap.written] ?? '').trim() : '',
        mcq: compColMap.mcq !== -1 ? String(r[compColMap.mcq] ?? '').trim() : '',
        practical: compColMap.practical !== -1 ? String(r[compColMap.practical] ?? '').trim() : '',
        directTotal: '',
      };
      displayInput = components
        .map((c) => (draft[c.key] !== '' ? `${c.en}:${draft[c.key]}` : ''))
        .filter(Boolean)
        .join(', ');
    } else {
      const rawMark = String(r[resolvedMarksCol] ?? '').trim();
      draft = { status: 'present', written: '', mcq: '', practical: '', directTotal: rawMark };
      displayInput = rawMark;
    }

    // Evaluate against examSubject (if component subject received single total column, validate flat total safely)
    const evalSubject = useComponents && !hasAnyComponentCol && marksCol !== -1
      ? { ...examSubject, writtenFull: null, mcqFull: null, practicalFull: null }
      : examSubject;

    const evaluation = evaluateMarkEntry({
      ...draft,
      examSubject: evalSubject,
      gradingSystem,
    });

    if (!evaluation.valid) {
      stats.invalid += 1;
      rows.push({
        rowIndex: i + 1,
        rawRoll,
        student,
        status: 'invalid',
        draft,
        evaluation,
        displayInput: displayInput || '—',
      });
    } else if (evaluation.isEmpty) {
      stats.blank += 1;
      rows.push({
        rowIndex: i + 1,
        rawRoll,
        student,
        status: 'blank',
        draft,
        evaluation,
        displayInput: '—',
      });
    } else {
      stats.valid += 1;
      if (evaluation.status === 'absent') stats.absent += 1;
      if (evaluation.status === 'exempt') stats.exempt += 1;
      rows.push({
        rowIndex: i + 1,
        rawRoll,
        student,
        status: evaluation.status,
        draft,
        evaluation,
        displayInput: displayInput || String(evaluation.total ?? ''),
      });
    }
  }

  return {
    ok: true,
    rows,
    stats,
    unmatchedRolls,
    duplicateRolls,
  };
}

/**
 * Matches spreadsheet headers against examSubjects for Student-wise Class Matrix import.
 */
function matchSubjectColumns(header, examSubjects) {
  const normHeaders = header.map(normalizeHeaderLabel);
  const rollCol = findHeaderCol(normHeaders, ['roll', 'রোল', 'roll no', 'রোল নম্বর', 'রোল নং']);
  const effectiveRollCol = rollCol !== -1 ? rollCol : 0;
  const nameCol = findHeaderCol(normHeaders, ['student name', 'name', 'শিক্ষার্থীর নাম', 'নাম']);

  const matched = [];
  const usedCols = new Set([effectiveRollCol]);
  if (nameCol !== -1) usedCols.add(nameCol);

  for (const esub of examSubjects) {
    const targetName = normalizeHeaderLabel(esub.subjectName);
    const targetCode = normalizeHeaderLabel(esub.subjectCode);

    let colIdx = -1;
    // 1. Exact subject name match
    if (targetName) {
      colIdx = normHeaders.findIndex((h, i) => !usedCols.has(i) && h === targetName);
    }
    // 2. Exact subject code match
    if (colIdx === -1 && targetCode) {
      colIdx = normHeaders.findIndex((h, i) => !usedCols.has(i) && h === targetCode);
    }
    // 3. Contains subject name match
    if (colIdx === -1 && targetName) {
      colIdx = normHeaders.findIndex((h, i) => !usedCols.has(i) && h && (h.includes(targetName) || targetName.includes(h)));
    }
    if (colIdx !== -1) {
      usedCols.add(colIdx);
      matched.push({ colIdx, examSubject: esub, headerLabel: String(header[colIdx] ?? '') });
    }
  }

  // 4. Positional fallback if zero names matched but column count looks like our template
  if (matched.length === 0 && header.length >= 2 + examSubjects.length) {
    const startIdx = nameCol !== -1 ? nameCol + 1 : 2;
    examSubjects.forEach((esub, idx) => {
      if (startIdx + idx < header.length && !usedCols.has(startIdx + idx)) {
        matched.push({ colIdx: startIdx + idx, examSubject: esub, headerLabel: String(header[startIdx + idx] ?? '') });
      }
    });
  }

  return { rollCol: effectiveRollCol, matched };
}

/**
 * Parses a 2D array (AOA) uploaded for Student-wise Class Matrix marks entry.
 */
export function parseMatrixImportAoa({
  aoa = [],
  examSubjects = [],
  students = [],
  gradingSystem = null,
}) {
  const nonEmptyRows = aoa.filter((r) => !isRowEmpty(r));
  if (nonEmptyRows.length < 2) {
    return {
      ok: false,
      errorBn: 'Excel ফাইলে হেডারসহ অন্তত একটি শিক্ষার্থীর সারি থাকতে হবে।',
      errorEn: 'The Excel sheet must contain a header row and at least one student row.',
      matchedSubjects: [],
      rows: [],
      stats: { studentsMatched: 0, validCells: 0, absentCells: 0, exemptCells: 0, invalidCells: 0, blankCells: 0, unmatchedRows: 0, duplicates: 0 },
      unmatchedRolls: [],
      duplicateRolls: [],
    };
  }

  const header = nonEmptyRows[0];
  const { rollCol, matched } = matchSubjectColumns(header, examSubjects);

  if (matched.length === 0) {
    return {
      ok: false,
      errorBn: 'Excel ফাইলের কোনো কলাম এই পরীক্ষার বিষয়ের নামের সাথে মেলেনি। অনুগ্রহ করে নমুনা ফাইল ডাউনলোড করে ব্যবহার করুন।',
      errorEn: 'No Excel column matched any subject in this exam. Please download and use the sample template.',
      matchedSubjects: [],
      rows: [],
      stats: { studentsMatched: 0, validCells: 0, absentCells: 0, exemptCells: 0, invalidCells: 0, blankCells: 0, unmatchedRows: 0, duplicates: 0 },
      unmatchedRolls: [],
      duplicateRolls: [],
    };
  }

  const rollMap = buildStudentRollMap(students);
  const seenRollKeys = new Set();
  const duplicateRolls = [];
  const unmatchedRolls = [];
  const rows = [];

  const stats = {
    studentsMatched: 0,
    validCells: 0,
    absentCells: 0,
    exemptCells: 0,
    invalidCells: 0,
    blankCells: 0,
    unmatchedRows: 0,
    duplicates: 0,
  };

  for (let i = 1; i < nonEmptyRows.length; i += 1) {
    const r = nonEmptyRows[i];
    const rawRoll = String(r[rollCol] ?? '').trim();
    if (!rawRoll) continue;

    const rollKey = normalizeRollKey(rawRoll);
    if (seenRollKeys.has(rollKey)) {
      duplicateRolls.push(rawRoll);
      stats.duplicates += 1;
    } else {
      seenRollKeys.add(rollKey);
    }

    const student = rollMap.get(rollKey);
    if (!student) {
      unmatchedRolls.push(rawRoll);
      stats.unmatchedRows += 1;
      rows.push({ rowIndex: i + 1, rawRoll, student: null, cells: [] });
      continue;
    }

    stats.studentsMatched += 1;
    const cells = [];

    for (const { colIdx, examSubject } of matched) {
      const rawValue = String(r[colIdx] ?? '').trim();
      const { parsed, evaluation } = evaluateMatrixCell({ rawValue, examSubject, gradingSystem });

      if (!evaluation.valid) {
        stats.invalidCells += 1;
        cells.push({
          examSubject,
          rawValue,
          status: 'invalid',
          evaluation,
        });
      } else if (evaluation.isEmpty) {
        stats.blankCells += 1;
        cells.push({
          examSubject,
          rawValue: '',
          status: 'blank',
          evaluation,
        });
      } else {
        stats.validCells += 1;
        if (parsed.token === 'absent') stats.absentCells += 1;
        if (parsed.token === 'exempt') stats.exemptCells += 1;
        cells.push({
          examSubject,
          rawValue: parsed.token === 'absent' ? 'Ab' : parsed.token === 'exempt' ? 'No' : rawValue,
          status: evaluation.status,
          evaluation,
        });
      }
    }

    rows.push({ rowIndex: i + 1, rawRoll, student, cells });
  }

  return {
    ok: true,
    matchedSubjects: matched.map((m) => m.examSubject),
    rows,
    stats,
    unmatchedRolls,
    duplicateRolls,
  };
}
