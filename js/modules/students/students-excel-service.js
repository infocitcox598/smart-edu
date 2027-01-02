/**
 * Smart Edu — Students Excel Import / Template Service (Pure Logic)
 * Builds 2D worksheet arrays for downloadable .xlsx student templates
 * and parses/validates uploaded Excel/CSV rows into student profile payloads.
 *
 * Kept free of DOM and bundler imports so Node unit tests run directly.
 */

import { normalizeDigits } from '../results/merit-rank-engine.js';
import { normalizeHeaderLabel, sanitizeSheetName } from '../marks/marks-excel-service.js';
import {
  validateStudentPayload,
  findDuplicateStudentRoll,
  findDuplicateStudentCode,
} from './students-service.js';

function normFullHeader(value) {
  return normalizeDigits(String(value ?? ''))
    .normalize('NFC')
    .toLowerCase()
    .replace(/[()[\]_\/\\:,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes Bengali or English gender text to canonical student gender id.
 */
export function normalizeStudentGender(raw) {
  const s = String(raw ?? '').normalize('NFC').trim().toLowerCase();
  if (!s) return '';
  if (['male', 'm', 'boy', 'ছাত্র', 'ছেলে', 'পুরুষ'].includes(s)) return 'male';
  if (['female', 'f', 'girl', 'ছাত্রী', 'মেয়ে', 'মহিলা'].includes(s)) return 'female';
  if (['other', 'o', 'অন্যান্য'].includes(s)) return 'other';
  return '';
}

/**
 * Normalizes Bengali or English status text to canonical student status id.
 */
export function normalizeStudentStatus(raw) {
  const s = String(raw ?? '').normalize('NFC').trim().toLowerCase();
  if (!s) return 'active';
  if (['inactive', 'নিষ্ক্রিয়', 'বন্ধ', 'disabled'].includes(s)) return 'inactive';
  if (['archived', 'প্রাক্তন', 'আর্কাইভ', 'প্রাক্তন / আর্কাইভ', 'alumni', 'left'].includes(s)) return 'archived';
  return 'active';
}

function normalizeTextCell(value) {
  return String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

function normalizeMobileCell(value) {
  const digits = normalizeDigits(String(value ?? '')).trim();
  return digits.replace(/\s+/g, '');
}

function classifyHeaderCell(rawHeader) {
  const full = normFullHeader(rawHeader);
  const base = normalizeHeaderLabel(rawHeader);
  if (!full && !base) return null;

  // Roll
  if (
    base === 'roll' ||
    base === 'রোল' ||
    base === 'roll no' ||
    base === 'roll number' ||
    base === 'রোল নম্বর' ||
    base === 'রোল নং' ||
    base === 'ক্রমিক' ||
    base === 'ক্রমিক নং' ||
    full.includes('roll no') ||
    full.includes('রোল নম্বর') ||
    (base.includes('roll') && !base.includes('name'))
  ) {
    return 'roll';
  }

  // Name (English) — check BEFORE generic "name"
  if (
    full.includes('english') ||
    full.includes('ইংরেজি') ||
    full === 'name en' ||
    full === 'en name' ||
    base === 'name en'
  ) {
    return 'nameEn';
  }

  // Name (Bengali) — check BEFORE generic "name"
  if (
    full.includes('bengali') ||
    full.includes('bangla') ||
    full.includes('বাংলা') ||
    full === 'name bn' ||
    full === 'bn name' ||
    base === 'name bn' ||
    base === 'নাম বাংলা' ||
    base === 'বাংলা নাম'
  ) {
    return 'nameBn';
  }

  // Student ID / Code
  if (
    full.includes('student id') ||
    full.includes('student code') ||
    full.includes('শিক্ষার্থী আইডি') ||
    base === 'আইডি' ||
    base === 'id' ||
    base === 'code' ||
    base === 'কোড'
  ) {
    return 'studentCode';
  }

  // Father Name
  if (
    full.includes('father') ||
    full.includes('পিতা') ||
    full.includes('বাবা') ||
    full.includes('guardian') ||
    full.includes('অভিভাবক')
  ) {
    return 'fatherName';
  }

  // Mother Name
  if (full.includes('mother') || full.includes('মাতা') || full.includes('মায়ের') || full.includes('মায়ের')) {
    return 'motherName';
  }

  // Mobile / Phone
  if (
    full.includes('mobile') ||
    full.includes('phone') ||
    full.includes('contact') ||
    full.includes('মোবাইল') ||
    full.includes('ফোন')
  ) {
    return 'mobile';
  }

  // Gender
  if (full.includes('gender') || full.includes('sex') || full.includes('লিঙ্গ')) {
    return 'gender';
  }

  // Date of Birth
  if (
    full === 'dob' ||
    full.includes('date of birth') ||
    full.includes('birth date') ||
    full.includes('জন্ম তারিখ') ||
    full.includes('জন্মতারিখ')
  ) {
    return 'dob';
  }

  // Blood Group
  if (full.includes('blood') || full.includes('রক্ত')) {
    return 'bloodGroup';
  }

  // Admission Date
  if (full.includes('admission') || full.includes('ভর্তি')) {
    return 'admissionDate';
  }

  // Address
  if (full.includes('address') || full.includes('ঠিকানা') || full.includes('গ্রাম')) {
    return 'address';
  }

  // Status
  if (full.includes('status') || full.includes('অবস্থা')) {
    return 'status';
  }

  // Notes
  if (full.includes('note') || full.includes('মন্তব্য') || full.includes('নোট')) {
    return 'notes';
  }

  // Generic student name fallback
  if (
    base === 'name' ||
    base === 'student name' ||
    base === 'নাম' ||
    base === 'শিক্ষার্থীর নাম' ||
    full.includes('শিক্ষার্থীর নাম') ||
    full.includes('student name')
  ) {
    return 'nameBn';
  }

  return null;
}

function buildInstructionsSheetAoa({ lang = 'bn', scopeLabel = '' }) {
  if (lang === 'bn') {
    return [
      ['Smart Edu — শিক্ষার্থী Excel আপলোড নির্দেশনা'],
      ...(scopeLabel ? [['নির্বাচিত শ্রেণি / শাখা', scopeLabel]] : []),
      [],
      ['কলামের নাম', 'আবশ্যিক?', 'ব্যাখ্যা ও উদাহরণ'],
      ['রোল (Roll)', 'হ্যাঁ', 'বাংলা বা ইংরেজি সংখ্যা (যেমন: 01, ০১, 2, 15)'],
      ['নাম বাংলা (Name BN)', 'হ্যাঁ*', 'বাংলা নাম (বাংলা অথবা ইংরেজি নামের যেকোনো একটি অবশ্যই দিতে হবে)'],
      ['নাম ইংরেজি (Name EN)', 'না', 'ইংরেজি নাম (যেমন: Mahmudul Hasan)'],
      ['শিক্ষার্থী আইডি (Student ID)', 'না', 'ইউনিক আইডি থাকলে দিন (যেমন: STU-001)'],
      ['পিতার নাম (Father Name)', 'না', 'শিক্ষার্থীর পিতার নাম'],
      ['মাতার নাম (Mother Name)', 'না', 'শিক্ষার্থীর মাতার নাম'],
      ['মোবাইল (Mobile)', 'না', 'অভিভাবকের মোবাইল নম্বর (যেমন: 01711000000)'],
      ['লিঙ্গ (Gender)', 'না', 'ছাত্র / ছাত্রী / অন্যান্য অথবা male / female / other'],
      ['জন্ম তারিখ (DOB)', 'না', 'YYYY-MM-DD ফরম্যাট (যেমন: 2014-05-12)'],
      ['ঠিকানা (Address)', 'না', 'গ্রাম/মহল্লা বা পূর্ণ ঠিকানা'],
      ['অবস্থা (Status)', 'না', 'সক্রিয় (active), নিষ্ক্রিয় (inactive), অথবা প্রাক্তন (archived)'],
      [],
      ['গুরুত্বপূর্ণ টিপস:'],
      ['১. প্রথম শিটের কলাম শিরোনাম পরিবর্তন করবেন না এবং ২য় সারি থেকে তথ্য বসান।'],
      ['২. নমুনা হিসেবে দেওয়া ৩টি সারি মুছে আপনার শিক্ষার্থীদের তথ্য লিখুন।'],
      ['৩. একই শ্রেণি/শাখায় ডুপ্লিকেট রোল বা একই শিক্ষার্থী আইডি স্বয়ংক্রিয়ভাবে বাদ দেওয়া হবে।'],
      ['৪. ফাইলটি .xlsx, .xls অথবা .csv হিসেবে সেভ করে আপলোড করুন।'],
    ];
  }

  return [
    ['Smart Edu — Student Excel Upload Instructions'],
    ...(scopeLabel ? [['Selected Class / Scope', scopeLabel]] : []),
    [],
    ['Column Name', 'Required?', 'Notes & Examples'],
    ['Roll', 'Yes', 'English or Bengali digits (e.g. 01, 2, 15)'],
    ['Name (Bengali)', 'Yes*', 'At least one of Bengali or English name is required'],
    ['Name (English)', 'No', 'English name (e.g. Mahmudul Hasan)'],
    ['Student ID', 'No', 'Optional unique ID (e.g. STU-001)'],
    ['Father Name', 'No', "Student's father name"],
    ['Mother Name', 'No', "Student's mother name"],
    ['Mobile', 'No', 'Guardian phone number (e.g. 01711000000)'],
    ['Gender', 'No', 'male / female / other (or ছাত্র / ছাত্রী / অন্যান্য)'],
    ['DOB', 'No', 'YYYY-MM-DD format (e.g. 2014-05-12)'],
    ['Address', 'No', 'Village / street address'],
    ['Status', 'No', 'active, inactive, or archived'],
    [],
    ['Tips:'],
    ['1. Keep the header row in Sheet 1 unchanged and enter data from row 2.'],
    ['2. Replace the 3 sample rows with your real student list.'],
    ['3. Duplicate rolls (within target scope) and duplicate Student IDs are automatically skipped.'],
    ['4. Save as .xlsx, .xls, or .csv and upload in Students Directory.'],
  ];
}

/**
 * Builds a downloadable 2-sheet .xlsx student import template.
 * Always uses an ASCII-safe filename for mobile browser/WebView compatibility.
 */
export function buildStudentsTemplateSheets({ lang = 'bn', scopeLabel = '' } = {}) {
  const isBn = lang === 'bn';
  const headers = isBn
    ? [
      'রোল (Roll)',
      'নাম বাংলা (Name BN)',
      'নাম ইংরেজি (Name EN)',
      'শিক্ষার্থী আইডি (Student ID)',
      'পিতার নাম (Father Name)',
      'মাতার নাম (Mother Name)',
      'মোবাইল (Mobile)',
      'লিঙ্গ (Gender)',
      'জন্ম তারিখ (DOB)',
      'ঠিকানা (Address)',
      'অবস্থা (Status)',
    ]
    : [
      'Roll',
      'Name (Bengali)',
      'Name (English)',
      'Student ID',
      'Father Name',
      'Mother Name',
      'Mobile',
      'Gender',
      'DOB',
      'Address',
      'Status',
    ];

  const sampleRows = isBn
    ? [
      ['01', 'মাহমুদুল হাসান', 'Mahmudul Hasan', 'STU-001', 'মোঃ আব্দুর রহমান', 'রাহেলা বেগম', '01711000001', 'ছাত্র', '2014-05-12', 'ঢাকা', 'সক্রিয়'],
      ['02', 'নুসরাত জাহান', 'Nusrat Jahan', 'STU-002', 'মোঃ কামরুল ইসলাম', 'ফাতেমা খাতুন', '01811000002', 'ছাত্রী', '2014-08-20', 'রাজশাহী', 'সক্রিয়'],
      ['03', 'তানভীর আহমেদ', 'Tanvir Ahmed', 'STU-003', 'মোঃ সাইফুল ইসলাম', 'আমেনা বেগম', '01911000003', 'ছাত্র', '2014-02-15', 'চট্টগ্রাম', 'সক্রিয়'],
    ]
    : [
      ['01', 'মাহমুদুল হাসান', 'Mahmudul Hasan', 'STU-001', 'Md. Abdur Rahman', 'Rahela Begum', '01711000001', 'male', '2014-05-12', 'Dhaka', 'active'],
      ['02', 'নুসরাত জাহান', 'Nusrat Jahan', 'STU-002', 'Md. Kamrul Islam', 'Fatema Khatun', '01811000002', 'female', '2014-08-20', 'Rajshahi', 'active'],
      ['03', 'তানভীর আহমেদ', 'Tanvir Ahmed', 'STU-003', 'Md. Saiful Islam', 'Amena Begum', '01911000003', 'male', '2014-02-15', 'Chattogram', 'active'],
    ];

  const studentsSheetName = sanitizeSheetName(isBn ? 'শিক্ষার্থী তালিকা' : 'Students', 'Students');
  const instructionsSheetName = sanitizeSheetName(isBn ? 'নির্দেশনা' : 'Instructions', 'Instructions');

  return {
    filename: 'smart-edu-students-template.xlsx',
    sheets: [
      {
        name: studentsSheetName,
        aoa: [headers, ...sampleRows],
        cols: [
          { wch: 12 },
          { wch: 24 },
          { wch: 22 },
          { wch: 18 },
          { wch: 22 },
          { wch: 22 },
          { wch: 16 },
          { wch: 12 },
          { wch: 14 },
          { wch: 20 },
          { wch: 12 },
        ],
      },
      {
        name: instructionsSheetName,
        aoa: buildInstructionsSheetAoa({ lang, scopeLabel }),
        cols: [{ wch: 28 }, { wch: 12 }, { wch: 52 }],
      },
    ],
  };
}

/**
 * Parses and validates an uploaded 2D array (AOA) of student rows against existing
 * students in the target academic scope.
 */
export function parseStudentsImportAoa({ aoa = [], existingStudents = [], scope = {} } = {}) {
  if (!Array.isArray(aoa) || aoa.length === 0) {
    return {
      ok: false,
      rows: [],
      stats: { total: 0, valid: 0, duplicate: 0, invalid: 0 },
      errorBn: 'Excel ফাইলটি খালি। কোনো তথ্য পাওয়া যায়নি।',
      errorEn: 'The uploaded Excel file is empty.',
    };
  }

  let headerRowIndex = -1;
  let colMap = {};

  const maxScan = Math.min(aoa.length, 10);
  for (let r = 0; r < maxScan; r += 1) {
    const row = aoa[r];
    if (!Array.isArray(row)) continue;
    const candidate = {};
    for (let c = 0; c < row.length; c += 1) {
      const field = classifyHeaderCell(row[c]);
      if (field && candidate[field] === undefined) {
        candidate[field] = c;
      }
    }
    if (candidate.roll !== undefined && (candidate.nameBn !== undefined || candidate.nameEn !== undefined)) {
      headerRowIndex = r;
      colMap = candidate;
      break;
    }
  }

  if (headerRowIndex === -1) {
    return {
      ok: false,
      rows: [],
      stats: { total: 0, valid: 0, duplicate: 0, invalid: 0 },
      errorBn: 'ফাইলে “রোল (Roll)” এবং “নাম (Name)” কলাম খুঁজে পাওয়া যায়নি। নমুনা Excel ডাউনলোড করে সঠিক ফরম্যাটে আপলোড করুন।',
      errorEn: 'Could not find "Roll" and "Name" columns. Please use the sample Excel template.',
    };
  }

  const targetScope = {
    academicYearId: String(scope.academicYearId || ''),
    classId: String(scope.classId || ''),
    sectionId: String(scope.sectionId || ''),
    groupId: String(scope.groupId || ''),
  };

  const workingExisting = Array.isArray(existingStudents) ? [...existingStudents] : [];
  const seenFileStudents = [];
  const rows = [];
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  const getCell = (row, key) => {
    const idx = colMap[key];
    return idx === undefined ? '' : row[idx];
  };

  for (let r = headerRowIndex + 1; r < aoa.length; r += 1) {
    const rawRow = aoa[r];
    if (!Array.isArray(rawRow)) continue;
    const hasAnyValue = rawRow.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const rawRoll = normalizeTextCell(getCell(rawRow, 'roll'));
    const rawNameBn = normalizeTextCell(getCell(rawRow, 'nameBn'));
    const rawNameEn = normalizeTextCell(getCell(rawRow, 'nameEn'));
    const rawCode = normalizeTextCell(getCell(rawRow, 'studentCode'));
    const rawFather = normalizeTextCell(getCell(rawRow, 'fatherName'));
    const rawMother = normalizeTextCell(getCell(rawRow, 'motherName'));
    const rawMobile = normalizeMobileCell(getCell(rawRow, 'mobile'));
    const rawGender = normalizeTextCell(getCell(rawRow, 'gender'));
    const rawDob = normalizeTextCell(getCell(rawRow, 'dob'));
    const rawBlood = normalizeTextCell(getCell(rawRow, 'bloodGroup'));
    const rawAdmission = normalizeTextCell(getCell(rawRow, 'admissionDate'));
    const rawAddress = normalizeTextCell(getCell(rawRow, 'address'));
    const rawStatus = normalizeTextCell(getCell(rawRow, 'status'));
    const rawNotes = normalizeTextCell(getCell(rawRow, 'notes'));

    const candidateRaw = {
      roll: rawRoll,
      nameBn: rawNameBn,
      nameEn: rawNameEn,
      studentCode: rawCode,
      fatherName: rawFather,
      motherName: rawMother,
      mobile: rawMobile,
      gender: normalizeStudentGender(rawGender),
      dob: rawDob,
      bloodGroup: rawBlood,
      admissionDate: rawAdmission,
      address: rawAddress,
      status: normalizeStudentStatus(rawStatus),
      notes: rawNotes,
      ...targetScope,
    };

    let cleanPayload;
    try {
      cleanPayload = validateStudentPayload(candidateRaw);
    } catch (err) {
      invalidCount += 1;
      rows.push({
        rowNumber: r + 1,
        status: 'invalid',
        reason: 'validation',
        messageBn: err?.messageBn || err?.message || 'তথ্য অসম্পূর্ণ বা ভুল।',
        messageEn: err?.messageEn || err?.message || 'Invalid or incomplete row.',
        data: candidateRaw,
      });
      continue;
    }

    const dupExistingRoll = findDuplicateStudentRoll(workingExisting, cleanPayload);
    if (dupExistingRoll) {
      duplicateCount += 1;
      rows.push({
        rowNumber: r + 1,
        status: 'duplicate',
        reason: 'existing_roll',
        messageBn: `রোল ${cleanPayload.roll} এই শ্রেণি/শাখায় ইতিমধ্যে আছে`,
        messageEn: `Roll ${cleanPayload.roll} already exists in this scope`,
        data: cleanPayload,
      });
      continue;
    }

    const dupFileRoll = findDuplicateStudentRoll(seenFileStudents, cleanPayload);
    if (dupFileRoll) {
      duplicateCount += 1;
      rows.push({
        rowNumber: r + 1,
        status: 'duplicate',
        reason: 'file_roll',
        messageBn: `ফাইলেই রোল ${cleanPayload.roll} একাধিকবার আছে`,
        messageEn: `Duplicate roll ${cleanPayload.roll} in file`,
        data: cleanPayload,
      });
      continue;
    }

    if (cleanPayload.studentCode) {
      const dupExistingCode = findDuplicateStudentCode(workingExisting, cleanPayload.studentCode);
      if (dupExistingCode) {
        duplicateCount += 1;
        rows.push({
          rowNumber: r + 1,
          status: 'duplicate',
          reason: 'existing_code',
          messageBn: `আইডি “${cleanPayload.studentCode}” ইতিমধ্যে ব্যবহৃত`,
          messageEn: `Student ID "${cleanPayload.studentCode}" already exists`,
          data: cleanPayload,
        });
        continue;
      }

      const dupFileCode = findDuplicateStudentCode(seenFileStudents, cleanPayload.studentCode);
      if (dupFileCode) {
        duplicateCount += 1;
        rows.push({
          rowNumber: r + 1,
          status: 'duplicate',
          reason: 'file_code',
          messageBn: `ফাইলেই আইডি “${cleanPayload.studentCode}” একাধিকবার আছে`,
          messageEn: `Duplicate Student ID "${cleanPayload.studentCode}" in file`,
          data: cleanPayload,
        });
        continue;
      }
    }

    seenFileStudents.push(cleanPayload);
    validCount += 1;
    rows.push({
      rowNumber: r + 1,
      status: 'valid',
      reason: '',
      messageBn: 'যোগযোগ্য',
      messageEn: 'Ready',
      data: cleanPayload,
    });
  }

  return {
    ok: true,
    headerRowIndex,
    detectedColumns: Object.keys(colMap),
    rows,
    stats: {
      total: rows.length,
      valid: validCount,
      duplicate: duplicateCount,
      invalid: invalidCount,
    },
  };
}
