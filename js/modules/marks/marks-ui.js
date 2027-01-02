/**
 * Smart Edu — Marks Entry Module UI
 * Fast, offline-first, keyboard- & mobile-friendly marks entry workspace.
 * Supports:
 *  - Subject-wise spreadsheet grid (Written/MCQ/Practical or direct total)
 *  - Student-wise full-exam marks entry sheet
 *  - Bengali & English digit input, live grading using each exam's grading system
 *  - Instant range validation, Absent / Exempt status toggles, Lock protection
 *  - Inline Quick Add Student (Single + Bulk paste) into SmartEduDB.students
 *  - Atomic batch save with dirty-state guard & Ctrl+S shortcut
 */

import { escapeHtml } from '../../core/security.js';
import {
  icon,
  formatNumber,
  openModal,
  confirmDialog,
  showToast,
} from '../../core/utilities.js';
import { getInstitutionDisplayName } from '../../core/i18n.js';
import { getNoMarkDisplayLabel } from '../../core/storage.js';
import { navigate } from '../../router.js';
import { getState } from '../../state.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import {
  loadMarksWorkspace,
  hasComponentMarks,
  getActiveComponents,
  evaluateMarkEntry,
  computeEntryStats,
  computeStudentSummary,
  parseQuickStudentLines,
  addQuickStudent,
  addBulkQuickStudents,
  saveSubjectMarksBatch,
  formatMatrixCellValue,
  evaluateMatrixCell,
  saveClassMatrixMarksBatch,
} from './marks-service.js';
import {
  buildSubjectTemplateSheets,
  buildMatrixTemplateSheets,
  parseSubjectImportAoa,
  parseMatrixImportAoa,
} from './marks-excel-service.js';
import {
  preloadXlsx,
  downloadMarksExcelWorkbook,
  downloadMarksCsvFallback,
  readExcelFileToAoa,
} from './marks-excel.js';

let entryMode = 'subject'; // 'subject' | 'student'
let selectedExamId = '';
let selectedExamSubjectId = '';
let selectedStudentId = '';
let filterClassId = '';
let filterSectionId = '';
let filterGroupId = '';
let searchQuery = '';
let statusFilter = 'all'; // 'all' | 'pending' | 'entered' | 'failed' | 'absent'

let cachedWs = null;
let draftByKey = new Map(); // rowKey => { status, written, mcq, practical, directTotal }
let baselineByKey = new Map(); // rowKey => serialized signature
let dirtyKeys = new Set();
let isSaving = false;
let shortcutBound = false;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function getErrText(err, lang) {
  if (lang === 'bn' && err?.messageBn) return err.messageBn;
  if (lang === 'en' && err?.messageEn) return err.messageEn;
  return err?.message || L(lang, 'সংরক্ষণ করা যায়নি।', 'Operation failed.');
}

function displayEntityName(item, lang) {
  if (!item) return '—';
  if (lang === 'bn') return item.nameBn || item.name || item.nameEn || '—';
  return item.nameEn || item.name || item.nameBn || '—';
}

function serializeDraft(d) {
  if (!d) return 'present||||';
  return [
    d.status || 'present',
    d.written ?? '',
    d.mcq ?? '',
    d.practical ?? '',
    d.directTotal ?? '',
  ].join('|');
}

function draftFromRecord(rec) {
  if (!rec) {
    return { status: 'present', written: '', mcq: '', practical: '', directTotal: '' };
  }
  const status = rec.status === 'absent' || rec.status === 'exempt' ? rec.status : 'present';
  return {
    status,
    written: rec.written !== null && rec.written !== undefined ? String(rec.written) : '',
    mcq: rec.mcq !== null && rec.mcq !== undefined ? String(rec.mcq) : '',
    practical: rec.practical !== null && rec.practical !== undefined ? String(rec.practical) : '',
    directTotal: rec.total !== null && rec.total !== undefined && status === 'present' ? String(rec.total) : '',
  };
}

function markRowDirty(rowKey) {
  const curr = serializeDraft(draftByKey.get(rowKey));
  const base = baselineByKey.get(rowKey) ?? 'present||||';
  if (curr !== base) dirtyKeys.add(rowKey);
  else dirtyKeys.delete(rowKey);
}

function clearDirtyState() {
  draftByKey.clear();
  baselineByKey.clear();
  dirtyKeys.clear();
}

function getSelectedExam(ws) {
  if (!ws || ws.exams.length === 0) return null;
  let exam = ws.exams.find((e) => e.id === selectedExamId);
  if (!exam) {
    exam = ws.exams[0];
    selectedExamId = exam.id;
  }
  return exam;
}

function getExamSubjects(ws, exam) {
  if (!ws || !exam) return [];
  return ws.examSubjects.filter((m) => m.examId === exam.id);
}

function getExamGradingSystem(ws, exam) {
  if (!ws || !exam) return null;
  const targetId = exam.gradingSystemId || STANDARD_GRADING_ID;
  return (
    ws.gradingSystems.find((g) => g.id === targetId) ||
    ws.gradingSystems.find((g) => g.id === STANDARD_GRADING_ID) ||
    ws.gradingSystems[0] ||
    null
  );
}

function getFilteredStudents(ws, exam) {
  if (!ws || !exam) return [];
  const effectiveClass = exam.classId || filterClassId;
  return ws.students.filter((stu) => {
    if (stu.status === 'inactive' || stu.status === 'archived') return false;
    if (exam.academicYearId && stu.academicYearId && stu.academicYearId !== exam.academicYearId) return false;
    if (effectiveClass && stu.classId !== effectiveClass) return false;
    if (filterSectionId && stu.sectionId !== filterSectionId) return false;
    if ((exam.groupId || filterGroupId) && stu.groupId && stu.groupId !== (exam.groupId || filterGroupId)) return false;
    return true;
  });
}

function matchesSearch(stu, query) {
  if (!query) return true;
  const hay = `${stu.roll || ''} ${stu.nameBn || ''} ${stu.nameEn || ''} ${stu.name || ''} ${stu.studentCode || ''}`.toLowerCase();
  return hay.includes(query);
}

function gradeDisplayText(ev, lang, noLabel = getNoMarkDisplayLabel(getState().prefs, lang)) {
  if (ev.status === 'absent') return L(lang, 'অনু.', 'Ab');
  if (ev.status === 'exempt') return noLabel;
  return ev.grade;
}

function statusPillHtml(evalResult, lang, noLabel = getNoMarkDisplayLabel(getState().prefs, lang)) {
  if (!evalResult.valid) {
    return `<span class="mk-pill is-invalid">${escapeHtml(L(lang, 'ভুল', 'Invalid'))}</span>`;
  }
  if (evalResult.status === 'absent') {
    return `<span class="mk-pill is-absent">${escapeHtml(L(lang, 'অনু.', 'Ab'))}</span>`;
  }
  if (evalResult.status === 'exempt') {
    return `<span class="mk-pill is-exempt">${escapeHtml(noLabel)}</span>`;
  }
  if (evalResult.isEmpty) {
    return `<span class="mk-pill is-pending">${escapeHtml(L(lang, 'বাকি', 'Pending'))}</span>`;
  }
  if (evalResult.passed) {
    return `<span class="mk-pill is-pass">${escapeHtml(L(lang, 'পাস', 'Pass'))}</span>`;
  }
  return `<span class="mk-pill is-fail">${escapeHtml(L(lang, 'ফেল', 'Fail'))}</span>`;
}

function gradeBadgeClass(ev) {
  if (!ev.valid) return 'is-invalid';
  if (ev.status === 'absent') return 'is-absent';
  if (ev.status === 'exempt') return 'is-exempt';
  if (ev.isEmpty) return 'is-pending';
  if (!ev.passed) return 'is-fail';
  if (ev.grade === 'A+') return 'is-top';
  return 'is-pass';
}

function buildExistingMarkMapForSubject(ws, exam, examSubject) {
  const map = new Map();
  if (!ws || !exam || !examSubject) return map;
  for (const m of ws.marks) {
    if (m.examId !== exam.id) continue;
    const matchByMapping = m.examSubjectId && m.examSubjectId === examSubject.id;
    const matchByLegacySubject = !m.examSubjectId && examSubject.subjectId && m.subjectId === examSubject.subjectId;
    if (matchByMapping || matchByLegacySubject) {
      map.set(m.studentId, m);
    }
  }
  return map;
}

function buildExistingMarkMapForStudent(ws, exam, student) {
  const map = new Map();
  if (!ws || !exam || !student) return map;
  for (const m of ws.marks) {
    if (m.examId !== exam.id || m.studentId !== student.id) continue;
    if (m.examSubjectId) map.set(m.examSubjectId, m);
    else if (m.subjectId) map.set(m.subjectId, m);
  }
  return map;
}

function matrixKey(studentId, examSubjectId) {
  return `${studentId}::${examSubjectId}`;
}

function buildExistingMarkMapForMatrix(ws, exam, students, examSubjects) {
  const map = new Map();
  if (!ws || !exam) return map;
  const studentSet = new Set(students.map((s) => s.id));
  const esubById = new Map(examSubjects.map((m) => [m.id, m]));
  const esubBySubjectId = new Map();
  for (const m of examSubjects) {
    if (m.subjectId && !esubBySubjectId.has(m.subjectId)) {
      esubBySubjectId.set(m.subjectId, m);
    }
  }
  for (const rec of ws.marks) {
    if (rec.examId !== exam.id || !studentSet.has(rec.studentId)) continue;
    const matched = (rec.examSubjectId && esubById.get(rec.examSubjectId))
      || (!rec.examSubjectId && rec.subjectId ? esubBySubjectId.get(rec.subjectId) : null);
    if (matched) {
      map.set(matrixKey(rec.studentId, matched.id), rec);
    }
  }
  return map;
}

function initMatrixDrafts(students, examSubjects, existingMap) {
  clearDirtyState();
  for (const stu of students) {
    for (const esub of examSubjects) {
      const k = matrixKey(stu.id, esub.id);
      const val = formatMatrixCellValue(existingMap.get(k));
      draftByKey.set(k, val);
      baselineByKey.set(k, val);
    }
  }
}

function markMatrixCellDirty(key) {
  const curr = String(draftByKey.get(key) ?? '').trim();
  const base = String(baselineByKey.get(key) ?? '').trim();
  if (curr !== base) dirtyKeys.add(key);
  else dirtyKeys.delete(key);
}

function buildComponentTooltip(rec, lang) {
  if (!rec || rec.status !== 'present') return '';
  const parts = [];
  if (rec.written !== null && rec.written !== undefined) parts.push(`${L(lang, 'লিখিত', 'W')}: ${rec.written}`);
  if (rec.mcq !== null && rec.mcq !== undefined) parts.push(`MCQ: ${rec.mcq}`);
  if (rec.practical !== null && rec.practical !== undefined) parts.push(`${L(lang, 'ব্যবহারিক', 'P')}: ${rec.practical}`);
  return parts.join(', ');
}

function matrixStatusText(status, lang) {
  if (status === 'pass') return L(lang, 'পাস', 'Pass');
  if (status === 'fail') return L(lang, 'ফেল', 'Fail');
  if (status === 'absent') return L(lang, 'অনু.', 'Abs.');
  return L(lang, 'বাকি', '—');
}

function getMatrixProgressStats(students, examSubjects, gradingSystem) {
  const totalCells = students.length * examSubjects.length;
  let filledCells = 0;
  let invalidCells = 0;
  for (const stu of students) {
    for (const esub of examSubjects) {
      const k = matrixKey(stu.id, esub.id);
      const rawValue = draftByKey.get(k) ?? '';
      const { evaluation } = evaluateMatrixCell({ rawValue, examSubject: esub, gradingSystem });
      if (!evaluation.valid) invalidCells += 1;
      else if (!evaluation.isEmpty) filledCells += 1;
    }
  }
  return { totalCells, filledCells, invalidCells };
}

function computeMatrixRowSummary(stu, examSubjects, gradingSystem) {
  const items = examSubjects.map((esub) => {
    const rawValue = draftByKey.get(matrixKey(stu.id, esub.id)) ?? '';
    const { evaluation } = evaluateMatrixCell({ rawValue, examSubject: esub, gradingSystem });
    return { examSubject: esub, evaluation };
  });
  return computeStudentSummary(items);
}

async function confirmDiscardIfDirty(lang) {
  if (dirtyKeys.size === 0) return true;
  const isMatrix = entryMode === 'student';
  return confirmDialog({
    title: L(lang, 'অসংরক্ষিত পরিবর্তন বাতিল করবেন?', 'Discard unsaved changes?'),
    message: L(
      lang,
      `আপনার ${dirtyKeys.size}টি ${isMatrix ? 'সেলের' : 'সারির'} নম্বর এখনো সংরক্ষণ করা হয়নি। পরিবর্তন করলে এগুলো হারিয়ে যাবে।`,
      `You have ${dirtyKeys.size} unsaved ${isMatrix ? 'cell(s)' : 'row(s)'}. Switching now will discard them.`,
    ),
    confirmLabel: L(lang, 'বাতিল করে এগিয়ে যান', 'Discard & Continue'),
    cancelLabel: L(lang, 'ফিরে যান', 'Stay Here'),
    danger: true,
  });
}

function initSubjectDrafts(students, existingMap) {
  clearDirtyState();
  for (const stu of students) {
    const draft = draftFromRecord(existingMap.get(stu.id));
    draftByKey.set(stu.id, draft);
    baselineByKey.set(stu.id, serializeDraft(draft));
  }
}

function renderKpiStripHtml(stats, lang, numFmt) {
  const pctDone = stats.totalStudents > 0
    ? Math.round((stats.enteredCount / stats.totalStudents) * 100)
    : 0;

  return `
    <div class="mk-kpi-grid">
      <div class="exam-kpi-card kpi-tone-navy">
        <div class="exam-kpi-top">
          <span class="exam-kpi-label">${escapeHtml(L(lang, 'মোট শিক্ষার্থী', 'Total Students'))}</span>
          <span class="kpi-icon">${icon('users', 'icon-sm')}</span>
        </div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(stats.totalStudents, numFmt))}</div>
        <div class="exam-kpi-meta">${escapeHtml(L(lang, 'নির্বাচিত তালিকায়', 'In active filter'))}</div>
      </div>

      <div class="exam-kpi-card kpi-tone-blue">
        <div class="exam-kpi-top">
          <span class="exam-kpi-label">${escapeHtml(L(lang, 'এন্ট্রি সম্পন্ন', 'Entered'))}</span>
          <span class="kpi-icon">${icon('checkCircle', 'icon-sm')}</span>
        </div>
        <div class="exam-kpi-value tabular-nums">
          ${escapeHtml(formatNumber(stats.enteredCount, numFmt))}<span class="mk-kpi-denom">/${escapeHtml(formatNumber(stats.totalStudents, numFmt))}</span>
        </div>
        <div class="mk-kpi-bar" aria-hidden="true"><div class="mk-kpi-bar-fill" style="width:${pctDone}%"></div></div>
        <div class="exam-kpi-meta tabular-nums">${escapeHtml(formatNumber(pctDone, numFmt))}% · ${escapeHtml(L(lang, `বাকি ${formatNumber(stats.pendingCount, numFmt)}`, `${formatNumber(stats.pendingCount, numFmt)} pending`))}</div>
      </div>

      <div class="exam-kpi-card kpi-tone-gold">
        <div class="exam-kpi-top">
          <span class="exam-kpi-label">${escapeHtml(L(lang, `অনু. / ${getNoMarkDisplayLabel(getState().prefs, lang)}`, `Ab / ${getNoMarkDisplayLabel(getState().prefs, lang)}`))}</span>
          <span class="kpi-icon">${icon('clock', 'icon-sm')}</span>
        </div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(stats.absentCount + stats.exemptCount, numFmt))}</div>
        <div class="exam-kpi-meta tabular-nums">${escapeHtml(L(lang, `অনু.: ${formatNumber(stats.absentCount, numFmt)} · No: ${formatNumber(stats.exemptCount, numFmt)}`, `Ab: ${formatNumber(stats.absentCount, numFmt)} · No: ${formatNumber(stats.exemptCount, numFmt)}`))}</div>
      </div>

      <div class="exam-kpi-card kpi-tone-green">
        <div class="exam-kpi-top">
          <span class="exam-kpi-label">${escapeHtml(L(lang, 'গড় নম্বর ও পাশের হার', 'Average & Pass Rate'))}</span>
          <span class="kpi-icon">${icon('award', 'icon-sm')}</span>
        </div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(stats.averagePercent, numFmt))}%</div>
        <div class="exam-kpi-meta tabular-nums">${escapeHtml(L(lang, `পাস: ${formatNumber(stats.passedCount, numFmt)} · ফেল: ${formatNumber(stats.failedCount, numFmt)} (${formatNumber(stats.passRate, numFmt)}%)`, `Pass: ${formatNumber(stats.passedCount, numFmt)} · Fail: ${formatNumber(stats.failedCount, numFmt)} (${formatNumber(stats.passRate, numFmt)}%)`))}</div>
      </div>
    </div>
  `;
}

function renderStickySaveBar(container, lang, numFmt, invalidCount, isLocked) {
  let bar = container.querySelector('#mk-sticky-bar');
  if (!bar) return;

  if (isLocked || (dirtyKeys.size === 0 && invalidCount === 0)) {
    bar.hidden = true;
    return;
  }

  const isMatrix = entryMode === 'student';
  const unitBn = isMatrix ? 'টি সেল' : 'টি সারি';
  const unitEn = isMatrix ? 'cell(s)' : 'row(s)';

  bar.hidden = false;
  bar.classList.toggle('has-error', invalidCount > 0);
  bar.innerHTML = `
    <div class="mk-sticky-info">
      <span class="mk-dirty-dot ${invalidCount > 0 ? 'is-error' : ''}"></span>
      <span>
        ${invalidCount > 0
          ? escapeHtml(L(lang, `${formatNumber(invalidCount, numFmt)}${unitBn}এ ভুল নম্বর আছে — সংরক্ষণের আগে ঠিক করুন`, `${formatNumber(invalidCount, numFmt)} invalid ${unitEn} — fix before saving`))
          : escapeHtml(L(lang, `অসংরক্ষিত পরিবর্তন: ${formatNumber(dirtyKeys.size, numFmt)}${unitBn}`, `Unsaved changes: ${formatNumber(dirtyKeys.size, numFmt)} ${unitEn}`))
        }
      </span>
    </div>
    <div class="mk-sticky-actions">
      <button type="button" class="btn btn-outline btn-sm" id="mk-reset-btn" ${isSaving ? 'disabled' : ''}>
        ${escapeHtml(L(lang, 'বাতিল', 'Discard'))}
      </button>
      <button type="button" class="btn btn-primary btn-sm" id="mk-save-btn" ${isSaving || invalidCount > 0 ? 'disabled' : ''}>
        ${icon('check', 'icon-sm')}
        ${escapeHtml(isSaving ? L(lang, 'সংরক্ষণ হচ্ছে...', 'Saving...') : L(lang, 'সব নম্বর সংরক্ষণ করুন', 'Save All Marks'))}
      </button>
    </div>
  `;

  bar.querySelector('#mk-reset-btn')?.addEventListener('click', () => {
    renderMarksEntryModule(container, { reloadDb: false });
  });
  bar.querySelector('#mk-save-btn')?.addEventListener('click', () => {
    handleSaveCurrent(container);
  });

  const inlineSaveBtn = container.querySelector('#mk-matrix-save-btn');
  if (inlineSaveBtn) {
    inlineSaveBtn.disabled = isLocked || isSaving || dirtyKeys.size === 0 || invalidCount > 0;
  }
}

async function handleSaveCurrent(container) {
  if (isSaving || !cachedWs) return;
  const state = getState();
  const lang = state.prefs.language;
  const exam = getSelectedExam(cachedWs);
  if (!exam || exam.status === 'locked') return;

  const gradingSystem = getExamGradingSystem(cachedWs, exam);
  const examSubjects = getExamSubjects(cachedWs, exam);

  isSaving = true;
  const saveBtn = container.querySelector('#mk-save-btn');
  const inlineSaveBtn = container.querySelector('#mk-matrix-save-btn');
  if (saveBtn) saveBtn.disabled = true;
  if (inlineSaveBtn) inlineSaveBtn.disabled = true;

  try {
    if (entryMode === 'subject') {
      const esub = examSubjects.find((m) => m.id === selectedExamSubjectId);
      const students = getFilteredStudents(cachedWs, exam);
      const existingMap = buildExistingMarkMapForSubject(cachedWs, exam, esub);
      const rows = students.map((stu) => ({
        student: stu,
        ...(draftByKey.get(stu.id) || draftFromRecord(null)),
      }));
      const res = await saveSubjectMarksBatch({ exam, examSubject: esub, rows, existingMarkMap: existingMap, gradingSystem });
      showToast(
        L(
          lang,
          `${res.saved}টি নম্বর সফলভাবে সংরক্ষণ হয়েছে${res.deleted ? ` (${res.deleted}টি মুছে ফেলা হয়েছে)` : ''}।`,
          `Saved ${res.saved} mark(s)${res.deleted ? ` (${res.deleted} cleared)` : ''}.`,
        ),
        'success',
      );
    } else {
      const students = getFilteredStudents(cachedWs, exam);
      const existingMap = buildExistingMarkMapForMatrix(cachedWs, exam, students, examSubjects);
      const cells = [];
      for (const stu of students) {
        for (const esub of examSubjects) {
          const k = matrixKey(stu.id, esub.id);
          cells.push({
            student: stu,
            examSubject: esub,
            existingRecord: existingMap.get(k) || null,
            rawValue: draftByKey.get(k) ?? '',
            dirty: dirtyKeys.has(k),
          });
        }
      }
      const res = await saveClassMatrixMarksBatch({ exam, cells, gradingSystem });
      showToast(
        L(
          lang,
          `${res.saved}টি নম্বর সফলভাবে সংরক্ষণ হয়েছে${res.deleted ? ` (${res.deleted}টি মুছে ফেলা হয়েছে)` : ''}।`,
          `Saved ${res.saved} mark(s)${res.deleted ? ` (${res.deleted} cleared)` : ''}.`,
        ),
        'success',
      );
    }

    isSaving = false;
    await renderMarksEntryModule(container, { reloadDb: true });
  } catch (err) {
    isSaving = false;
    showToast(getErrText(err, lang), 'danger');
    if (saveBtn) saveBtn.disabled = false;
    if (inlineSaveBtn) inlineSaveBtn.disabled = dirtyKeys.size === 0;
  }
}

async function handleDownloadExcelTemplate({ ws, exam, examSubjects, activeSubject, students, lang }) {
  if (!exam || examSubjects.length === 0) return;
  const noLabel = getNoMarkDisplayLabel(getState().prefs, lang);
  let workbookSpec = null;
  try {
    if (entryMode === 'subject' && activeSubject) {
      const existingMap = buildExistingMarkMapForSubject(ws, exam, activeSubject);
      workbookSpec = buildSubjectTemplateSheets({
        exam,
        examSubject: activeSubject,
        students,
        existingMarkMap: existingMap,
        lang,
        noLabel,
      });
    } else {
      const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
      const activeClassId = exam.classId || filterClassId;
      const classLabel = activeClassId ? (classMap.get(activeClassId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');
      const existingMatrixMap = buildExistingMarkMapForMatrix(ws, exam, students, examSubjects);
      workbookSpec = buildMatrixTemplateSheets({
        exam,
        classLabel,
        examSubjects,
        students,
        existingMatrixMap,
        lang,
        noLabel,
      });
    }

    await downloadMarksExcelWorkbook(workbookSpec);
    showToast(
      L(
        lang,
        students.length > 0
          ? 'শিক্ষার্থীদের তালিকাসহ নমুনা Excel ফাইল (.xlsx) ডাউনলোড হয়েছে।'
          : 'উদাহরণসহ নমুনা Excel ফাইল (.xlsx) ডাউনলোড হয়েছে।',
        students.length > 0
          ? 'Sample Excel template (.xlsx) downloaded with current students.'
          : 'Sample Excel template (.xlsx) downloaded with example rows.',
      ),
      'success',
    );
  } catch (err) {
    console.error('Excel template download failed, falling back to CSV:', err);
    if (workbookSpec?.sheets?.[0]?.aoa) {
      try {
        downloadMarksCsvFallback({
          filename: workbookSpec.filename,
          aoa: workbookSpec.sheets[0].aoa,
        });
        showToast(
          L(
            lang,
            'Excel (.csv) নমুনা ফাইল ডাউনলোড হয়েছে—এটি সরাসরি Microsoft Excel-এ খোলা যাবে।',
            'Downloaded Excel-compatible (.csv) template.',
          ),
          'success',
        );
        return;
      } catch (csvErr) {
        console.error('CSV fallback download failed:', csvErr);
      }
    }
    showToast(getErrText(err, lang), 'danger');
  }
}

function openSubjectImportPreviewModal({ container, parsed, ws, exam, examSubject, students, gradingSystem, lang, numFmt }) {
  const noLabel = getNoMarkDisplayLabel(getState().prefs, lang);
  const { stats, rows, unmatchedRolls, duplicateRolls } = parsed;
  const existingMap = buildExistingMarkMapForSubject(ws, exam, examSubject);
  const previewRows = rows.slice(0, 60);
  const isLocked = exam.status === 'locked';

  const applyToDraft = (keepBlank) => {
    let applied = 0;
    for (const r of rows) {
      if (!r.student || !r.draft || !r.evaluation || !r.evaluation.valid) continue;
      if (r.evaluation.isEmpty && keepBlank) continue;
      draftByKey.set(r.student.id, { ...r.draft });
      markRowDirty(r.student.id);
      applied += 1;
    }
    return applied;
  };

  openModal({
    title: L(lang, `Excel ইমপোর্ট প্রিভিউ — ${examSubject.subjectName}`, `Excel Import Preview — ${examSubject.subjectName}`),
    maxWidth: '780px',
    bodyHtml: `
      <div class="stack-md">
        <div class="mk-imp-stats">
          <div class="mk-imp-stat is-pass"><span>${escapeHtml(L(lang, 'সঠিক নম্বর', 'Valid'))}</span><strong>${escapeHtml(formatNumber(stats.valid, numFmt))}</strong></div>
          <div class="mk-imp-stat is-abs"><span>${escapeHtml(L(lang, 'অনু. (Ab)', 'Absent (Ab)'))}</span><strong>${escapeHtml(formatNumber(stats.absent, numFmt))}</strong></div>
          <div class="mk-imp-stat is-ex"><span>${escapeHtml(L(lang, `No (${noLabel})`, `No (${noLabel})`))}</span><strong>${escapeHtml(formatNumber(stats.exempt, numFmt))}</strong></div>
          <div class="mk-imp-stat is-err"><span>${escapeHtml(L(lang, 'ভুল নম্বর', 'Invalid'))}</span><strong>${escapeHtml(formatNumber(stats.invalid, numFmt))}</strong></div>
          <div class="mk-imp-stat"><span>${escapeHtml(L(lang, 'অচেনা রোল', 'Unmatched'))}</span><strong>${escapeHtml(formatNumber(stats.unmatched, numFmt))}</strong></div>
        </div>

        ${unmatchedRolls.length > 0 ? `
          <p class="mk-imp-note is-warn">
            ${escapeHtml(L(
              lang,
              `অচেনা রোল (বাদ যাবে): ${unmatchedRolls.slice(0, 12).join(', ')}${unmatchedRolls.length > 12 ? '...' : ''}`,
              `Unmatched rolls (skipped): ${unmatchedRolls.slice(0, 12).join(', ')}${unmatchedRolls.length > 12 ? '...' : ''}`,
            ))}
          </p>
        ` : ''}
        ${duplicateRolls.length > 0 ? `
          <p class="mk-imp-note is-warn">
            ${escapeHtml(L(
              lang,
              `ডুপ্লিকেট রোল পাওয়া গেছে: ${[...new Set(duplicateRolls)].slice(0, 10).join(', ')} (সর্বশেষ সারি ব্যবহৃত হবে)।`,
              `Duplicate rolls found: ${[...new Set(duplicateRolls)].slice(0, 10).join(', ')} (last row will be used).`,
            ))}
          </p>
        ` : ''}

        <label class="mk-imp-opt">
          <input type="checkbox" id="mk-imp-keep-blank" checked />
          <span>${escapeHtml(L(lang, 'ফাঁকা ঘরগুলো আগের নম্বর অপরিবর্তিত রাখবে (মুছবে না)', 'Keep existing marks unchanged for blank rows'))}</span>
        </label>

        <div class="mk-imp-table-wrap">
          <table class="data-table mk-imp-table">
            <thead>
              <tr>
                <th class="col-center">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                <th class="col-center">${escapeHtml(L(lang, 'Excel মান', 'Excel Value'))}</th>
                <th class="col-center">${escapeHtml(L(lang, 'ফলাফল / অবস্থা', 'Status'))}</th>
              </tr>
            </thead>
            <tbody>
              ${previewRows.map((r) => {
                let badgeHtml = '';
                let rowCls = '';
                if (r.status === 'unmatched') {
                  rowCls = 'mk-imp-row-muted';
                  badgeHtml = `<span class="mk-pill is-pending">${escapeHtml(L(lang, 'অচেনা রোল', 'Unmatched'))}</span>`;
                } else if (r.status === 'invalid') {
                  rowCls = 'mk-imp-row-err';
                  badgeHtml = `<span class="mk-pill is-invalid" title="${escapeHtml(r.evaluation?.errors?.[0] || '')}">${escapeHtml(r.evaluation?.errors?.[0] || L(lang, 'ভুল নম্বর', 'Invalid'))}</span>`;
                } else if (r.status === 'blank') {
                  rowCls = 'mk-imp-row-muted';
                  badgeHtml = `<span class="mk-pill is-pending">${escapeHtml(L(lang, 'ফাঁকা', 'Blank'))}</span>`;
                } else {
                  badgeHtml = statusPillHtml(r.evaluation, lang, noLabel);
                }
                return `
                  <tr class="${rowCls}">
                    <td class="col-center tabular-nums"><strong>${escapeHtml(r.rawRoll)}</strong></td>
                    <td>${escapeHtml(r.student ? displayEntityName(r.student, lang) : L(lang, '— তালিকাভুক্ত নয় —', '— Not found —'))}</td>
                    <td class="col-center tabular-nums">${escapeHtml(r.displayInput || '—')}</td>
                    <td class="col-center">${badgeHtml}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${rows.length > previewRows.length ? `
          <p class="mk-imp-note">${escapeHtml(L(lang, `মোট ${formatNumber(rows.length, numFmt)}টি সারির মধ্যে প্রথম ${formatNumber(previewRows.length, numFmt)}টি দেখানো হয়েছে।`, `Showing first ${previewRows.length} of ${rows.length} rows.`))}</p>
        ` : ''}
      </div>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="button" class="btn btn-outline" id="mk-imp-apply-btn" ${isLocked || (stats.valid === 0 && stats.blank === 0) ? 'disabled' : ''}>
        ${escapeHtml(L(lang, 'গ্রিডে বসান', 'Load to Grid'))}
      </button>
      <button type="button" class="btn btn-primary" id="mk-imp-save-btn" ${isLocked || stats.valid === 0 ? 'disabled' : ''}>
        ${icon('check', 'icon-sm')}
        ${escapeHtml(L(lang, 'সরাসরি সংরক্ষণ করুন', 'Save Now'))}
      </button>
    `,
    onMount: (root, close) => {
      const keepBlankEl = root.querySelector('#mk-imp-keep-blank');
      root.querySelector('#mk-imp-apply-btn')?.addEventListener('click', () => {
        const keepBlank = Boolean(keepBlankEl?.checked);
        const applied = applyToDraft(keepBlank);
        close();
        renderSubjectGrid(container, ws, exam, examSubject, students, gradingSystem);
        showToast(
          L(lang, `${formatNumber(applied, numFmt)}টি সারি গ্রিডে বসানো হয়েছে — যাচাই করে সংরক্ষণ করুন।`, `Loaded ${applied} row(s) into the grid. Review and save.`),
          applied > 0 ? 'success' : 'info',
        );
      });

      root.querySelector('#mk-imp-save-btn')?.addEventListener('click', async () => {
        const keepBlank = Boolean(keepBlankEl?.checked);
        const saveBtn = root.querySelector('#mk-imp-save-btn');
        if (saveBtn) saveBtn.disabled = true;
        try {
          const byStudentId = new Map();
          for (const r of rows) {
            if (!r.student || !r.draft || !r.evaluation || !r.evaluation.valid) continue;
            if (r.evaluation.isEmpty && keepBlank) continue;
            byStudentId.set(r.student.id, r.draft);
          }
          const entries = Array.from(byStudentId.entries()).map(([stuId, draft]) => ({
            student: students.find((s) => s.id === stuId),
            existingRecord: existingMap.get(stuId) || null,
            draft,
          })).filter((e) => e.student);

          if (entries.length === 0) {
            showToast(L(lang, 'সংরক্ষণের মতো কোনো সঠিক নম্বর নেই।', 'No valid marks to save.'), 'info');
            if (saveBtn) saveBtn.disabled = false;
            return;
          }

          const res = await saveSubjectMarksBatch({ exam, examSubject, entries, gradingSystem });
          close();
          await renderMarksEntryModule(container, { reloadDb: true });
          showToast(
            L(
              lang,
              `Excel থেকে ${formatNumber(res.saved, numFmt)}টি নম্বর সফলভাবে সংরক্ষণ হয়েছে${res.deleted ? ` (${formatNumber(res.deleted, numFmt)}টি মুছে ফেলা হয়েছে)` : ''}।`,
              `Saved ${res.saved} mark(s) from Excel${res.deleted ? ` (${res.deleted} cleared)` : ''}.`,
            ),
            'success',
          );
        } catch (err) {
          showToast(getErrText(err, lang), 'danger');
          if (saveBtn) saveBtn.disabled = false;
        }
      });
    },
  });
}

function openMatrixImportPreviewModal({ container, parsed, ws, exam, examSubjects, students, gradingSystem, lang, numFmt }) {
  const noLabel = getNoMarkDisplayLabel(getState().prefs, lang);
  const { matchedSubjects, rows, stats, unmatchedRolls, duplicateRolls } = parsed;
  const existingMatrixMap = buildExistingMarkMapForMatrix(ws, exam, students, examSubjects);
  const previewRows = rows.filter((r) => r.student).slice(0, 40);
  const isLocked = exam.status === 'locked';

  const applyToDraft = (keepBlank) => {
    let applied = 0;
    for (const r of rows) {
      if (!r.student) continue;
      for (const c of r.cells) {
        if (!c.evaluation || !c.evaluation.valid) continue;
        if (c.evaluation.isEmpty && keepBlank) continue;
        const k = matrixKey(r.student.id, c.examSubject.id);
        draftByKey.set(k, c.rawValue);
        markMatrixCellDirty(k);
        applied += 1;
      }
    }
    return applied;
  };

  openModal({
    title: L(lang, 'Excel ইমপোর্ট প্রিভিউ (সকল বিষয়)', 'Excel Import Preview (Class Matrix)'),
    maxWidth: '880px',
    bodyHtml: `
      <div class="stack-md">
        <div class="mk-imp-stats">
          <div class="mk-imp-stat"><span>${escapeHtml(L(lang, 'ম্যাচ শিক্ষার্থী', 'Students'))}</span><strong>${escapeHtml(formatNumber(stats.studentsMatched, numFmt))}</strong></div>
          <div class="mk-imp-stat is-pass"><span>${escapeHtml(L(lang, 'সঠিক ঘর', 'Valid Cells'))}</span><strong>${escapeHtml(formatNumber(stats.validCells, numFmt))}</strong></div>
          <div class="mk-imp-stat is-abs"><span>${escapeHtml(L(lang, 'অনু. (Ab)', 'Absent (Ab)'))}</span><strong>${escapeHtml(formatNumber(stats.absentCells, numFmt))}</strong></div>
          <div class="mk-imp-stat is-ex"><span>${escapeHtml(L(lang, `No (${noLabel})`, `No (${noLabel})`))}</span><strong>${escapeHtml(formatNumber(stats.exemptCells, numFmt))}</strong></div>
          <div class="mk-imp-stat is-err"><span>${escapeHtml(L(lang, 'ভুল ঘর', 'Invalid'))}</span><strong>${escapeHtml(formatNumber(stats.invalidCells, numFmt))}</strong></div>
        </div>

        <p class="mk-imp-note">
          ${escapeHtml(L(
            lang,
            `ম্যাচ হওয়া বিষয় (${formatNumber(matchedSubjects.length, numFmt)}টি): ${matchedSubjects.map((s) => s.subjectName).join(', ')}`,
            `Matched subjects (${matchedSubjects.length}): ${matchedSubjects.map((s) => s.subjectName).join(', ')}`,
          ))}
        </p>

        ${unmatchedRolls.length > 0 ? `
          <p class="mk-imp-note is-warn">
            ${escapeHtml(L(
              lang,
              `অচেনা রোল (বাদ যাবে): ${unmatchedRolls.slice(0, 12).join(', ')}${unmatchedRolls.length > 12 ? '...' : ''}`,
              `Unmatched rolls (skipped): ${unmatchedRolls.slice(0, 12).join(', ')}${unmatchedRolls.length > 12 ? '...' : ''}`,
            ))}
          </p>
        ` : ''}
        ${duplicateRolls.length > 0 ? `
          <p class="mk-imp-note is-warn">
            ${escapeHtml(L(
              lang,
              `ডুপ্লিকেট রোল পাওয়া গেছে: ${[...new Set(duplicateRolls)].slice(0, 10).join(', ')} (সর্বশেষ সারি ব্যবহৃত হবে)।`,
              `Duplicate rolls found: ${[...new Set(duplicateRolls)].slice(0, 10).join(', ')} (last row will be used).`,
            ))}
          </p>
        ` : ''}

        <label class="mk-imp-opt">
          <input type="checkbox" id="mk-imp-keep-blank" checked />
          <span>${escapeHtml(L(lang, 'ফাঁকা ঘরগুলো আগের নম্বর অপরিবর্তিত রাখবে (মুছবে না)', 'Keep existing marks unchanged for blank cells'))}</span>
        </label>

        <div class="mk-imp-table-wrap">
          <table class="data-table mk-imp-table">
            <thead>
              <tr>
                <th class="col-center">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                ${matchedSubjects.map((s) => `<th class="col-center">${escapeHtml(s.subjectName)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${previewRows.map((r) => `
                <tr>
                  <td class="col-center tabular-nums"><strong>${escapeHtml(r.rawRoll)}</strong></td>
                  <td>${escapeHtml(displayEntityName(r.student, lang))}</td>
                  ${r.cells.map((c) => {
                    if (c.status === 'invalid') {
                      return `<td class="col-center mk-imp-cell-err" title="${escapeHtml(c.evaluation?.errors?.[0] || '')}">${escapeHtml(c.rawValue || '!')}</td>`;
                    }
                    if (c.status === 'blank') return '<td class="col-center text-muted">—</td>';
                    if (c.status === 'absent') return `<td class="col-center mk-imp-cell-abs">${escapeHtml(L(lang, 'অনু.', 'Ab'))}</td>`;
                    if (c.status === 'exempt') return `<td class="col-center mk-imp-cell-ex">${escapeHtml(noLabel)}</td>`;
                    return `<td class="col-center tabular-nums">${escapeHtml(c.rawValue)}</td>`;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${stats.studentsMatched > previewRows.length ? `
          <p class="mk-imp-note">${escapeHtml(L(lang, `মোট ${formatNumber(stats.studentsMatched, numFmt)} জন শিক্ষার্থীর মধ্যে প্রথম ${formatNumber(previewRows.length, numFmt)} জন দেখানো হয়েছে।`, `Showing first ${previewRows.length} of ${stats.studentsMatched} matched students.`))}</p>
        ` : ''}
      </div>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="button" class="btn btn-outline" id="mk-imp-apply-btn" ${isLocked || stats.validCells === 0 ? 'disabled' : ''}>
        ${escapeHtml(L(lang, 'গ্রিডে বসান', 'Load to Grid'))}
      </button>
      <button type="button" class="btn btn-primary" id="mk-imp-save-btn" ${isLocked || stats.validCells === 0 ? 'disabled' : ''}>
        ${icon('check', 'icon-sm')}
        ${escapeHtml(L(lang, 'সরাসরি সংরক্ষণ করুন', 'Save Now'))}
      </button>
    `,
    onMount: (root, close) => {
      const keepBlankEl = root.querySelector('#mk-imp-keep-blank');
      root.querySelector('#mk-imp-apply-btn')?.addEventListener('click', () => {
        const keepBlank = Boolean(keepBlankEl?.checked);
        const applied = applyToDraft(keepBlank);
        close();
        renderClassMatrixSheet(container, ws, exam, examSubjects, students, gradingSystem);
        showToast(
          L(lang, `${formatNumber(applied, numFmt)}টি নম্বর গ্রিডে বসানো হয়েছে — যাচাই করে সংরক্ষণ করুন।`, `Loaded ${applied} cell(s) into the grid. Review and save.`),
          applied > 0 ? 'success' : 'info',
        );
      });

      root.querySelector('#mk-imp-save-btn')?.addEventListener('click', async () => {
        const keepBlank = Boolean(keepBlankEl?.checked);
        const saveBtn = root.querySelector('#mk-imp-save-btn');
        if (saveBtn) saveBtn.disabled = true;
        try {
          const cellMap = new Map();
          for (const r of rows) {
            if (!r.student) continue;
            for (const c of r.cells) {
              if (!c.evaluation || !c.evaluation.valid) continue;
              if (c.evaluation.isEmpty && keepBlank) continue;
              const k = matrixKey(r.student.id, c.examSubject.id);
              cellMap.set(k, {
                dirty: true,
                student: r.student,
                examSubject: c.examSubject,
                existingRecord: existingMatrixMap.get(k) || null,
                rawValue: c.rawValue,
              });
            }
          }
          const cells = Array.from(cellMap.values());
          if (cells.length === 0) {
            showToast(L(lang, 'সংরক্ষণের মতো কোনো সঠিক নম্বর নেই।', 'No valid marks to save.'), 'info');
            if (saveBtn) saveBtn.disabled = false;
            return;
          }

          const res = await saveClassMatrixMarksBatch({ exam, cells, gradingSystem });
          close();
          await renderMarksEntryModule(container, { reloadDb: true });
          showToast(
            L(
              lang,
              `Excel থেকে ${formatNumber(res.saved, numFmt)}টি নম্বর সফলভাবে সংরক্ষণ হয়েছে${res.deleted ? ` (${formatNumber(res.deleted, numFmt)}টি মুছে ফেলা হয়েছে)` : ''}।`,
              `Saved ${res.saved} mark(s) from Excel${res.deleted ? ` (${res.deleted} cleared)` : ''}.`,
            ),
            'success',
          );
        } catch (err) {
          showToast(getErrText(err, lang), 'danger');
          if (saveBtn) saveBtn.disabled = false;
        }
      });
    },
  });
}

async function handleImportExcelFile({ container, file, ws, exam, examSubjects, activeSubject, students, gradingSystem, lang, numFmt }) {
  if (!file || !exam || exam.status === 'locked') return;
  if (students.length === 0) {
    showToast(L(lang, 'আগে শিক্ষার্থী যোগ করুন, তারপর Excel ফাইল ইমপোর্ট করুন।', 'Add students first before importing an Excel file.'), 'warning');
    return;
  }

  try {
    const { aoa } = await readExcelFileToAoa(file);
    if (entryMode === 'subject' && activeSubject) {
      const parsed = parseSubjectImportAoa({ aoa, examSubject: activeSubject, students, gradingSystem });
      if (!parsed.ok) {
        showToast(L(lang, parsed.errorBn, parsed.errorEn), 'warning');
        return;
      }
      openSubjectImportPreviewModal({ container, parsed, ws, exam, examSubject: activeSubject, students, gradingSystem, lang, numFmt });
    } else {
      const parsed = parseMatrixImportAoa({ aoa, examSubjects, students, gradingSystem });
      if (!parsed.ok) {
        showToast(L(lang, parsed.errorBn, parsed.errorEn), 'warning');
        return;
      }
      openMatrixImportPreviewModal({ container, parsed, ws, exam, examSubjects, students, gradingSystem, lang, numFmt });
    }
  } catch (err) {
    showToast(getErrText(err, lang), 'danger');
  }
}

function openQuickStudentModal(container, ws, exam) {
  const lang = getState().prefs.language;
  const defaultYearId = exam?.academicYearId || ws.academicYears[0]?.id || '';
  const defaultClassId = exam?.classId || filterClassId || '';
  const defaultSectionId = filterSectionId || '';
  const defaultGroupId = exam?.groupId || filterGroupId || '';

  let activeTab = 'single'; // 'single' | 'bulk'

  openModal({
    title: L(lang, 'দ্রুত শিক্ষার্থী যোগ করুন', 'Quick Add Students'),
    maxWidth: '580px',
    bodyHtml: '<div id="mk-stu-modal-body"></div>',
    actionsHtml: '<div id="mk-stu-modal-actions" style="display:flex;gap:8px;justify-content:flex-end;width:100%;"></div>',
    onMount: (root, close) => {
      const bodyEl = root.querySelector('#mk-stu-modal-body');
      const actionsEl = root.querySelector('#mk-stu-modal-actions');

      const renderTabs = () => {
        const sectionsForClass = (cid) => ws.sections.filter((s) => !cid || s.classId === cid);
        const scopeHtml = `
          <div class="form-grid" style="margin-bottom: 12px;">
            <div class="form-field">
              <label class="form-label" for="qs-class">${escapeHtml(L(lang, 'শ্রেণি (ঐচ্ছিক)', 'Class (optional)'))}</label>
              <select id="qs-class" class="form-select" ${exam?.classId ? 'disabled' : ''}>
                <option value="">${escapeHtml(L(lang, '— শ্রেণি ছাড়াই —', '— No specific class —'))}</option>
                ${ws.classes.map((c) => `
                  <option value="${escapeHtml(c.id)}" ${defaultClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>
                `).join('')}
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="qs-section">${escapeHtml(L(lang, 'শাখা (ঐচ্ছিক)', 'Section (optional)'))}</label>
              <select id="qs-section" class="form-select">
                <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— Any section —'))}</option>
                ${sectionsForClass(defaultClassId).map((s) => `
                  <option value="${escapeHtml(s.id)}" ${defaultSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>
                `).join('')}
              </select>
            </div>
          </div>
        `;

        bodyEl.innerHTML = `
          <div class="mk-modal-tabs" role="tablist">
            <button type="button" class="mk-modal-tab ${activeTab === 'single' ? 'is-active' : ''}" data-qs-tab="single">
              ${escapeHtml(L(lang, 'একজন করে যোগ', 'Single Student'))}
            </button>
            <button type="button" class="mk-modal-tab ${activeTab === 'bulk' ? 'is-active' : ''}" data-qs-tab="bulk">
              ${escapeHtml(L(lang, 'একসাথে অনেকগুলো (Paste)', 'Bulk Paste'))}
            </button>
          </div>
          ${scopeHtml}
          <form id="qs-form" class="stack-md">
            ${activeTab === 'single' ? `
              <div class="form-grid">
                <div class="form-field">
                  <label class="form-label" for="qs-roll">${escapeHtml(L(lang, 'রোল নম্বর', 'Roll Number'))} <span class="form-required">*</span></label>
                  <input id="qs-roll" class="form-input" type="text" inputmode="numeric" placeholder="যেমন: 1 বা ১" required />
                </div>
                <div class="form-field">
                  <label class="form-label" for="qs-name-bn">${escapeHtml(L(lang, 'শিক্ষার্থীর নাম (বাংলা)', 'Student Name (Bengali)'))} <span class="form-required">*</span></label>
                  <input id="qs-name-bn" class="form-input" type="text" placeholder="যেমন: মাহমুদুল হাসান" required />
                </div>
                <div class="form-field is-full">
                  <label class="form-label" for="qs-name-en">${escapeHtml(L(lang, 'নাম (ইংরেজি, ঐচ্ছিক)', 'Name (English, optional)'))}</label>
                  <input id="qs-name-en" class="form-input" type="text" placeholder="e.g. Mahmudul Hasan" />
                </div>
              </div>
            ` : `
              <div class="form-field">
                <label class="form-label" for="qs-bulk">${escapeHtml(L(lang, 'প্রতি লাইনে একজন শিক্ষার্থী লিখুন (রোল, নাম)', 'One student per line (Roll, Name)'))}</label>
                <textarea id="qs-bulk" class="form-textarea" rows="6" placeholder="1, মাহমুদুল হাসান&#10;2, আরিফুল ইসলাম&#10;৩, ফাতেমা খাতুন"></textarea>
                <div class="form-hint">${escapeHtml(L(lang, 'কমা, স্পেস, হাইফেন বা ট্যাব — যেকোনোভাবে রোল ও নাম আলাদা করা যাবে। বাংলা ও ইংরেজি উভয় সংখ্যা সমর্থিত।', 'Separate roll and name using comma, tab, hyphen, or space. Bengali and English digits are supported.'))}</div>
              </div>
            `}
            <div id="qs-error" class="form-error" hidden></div>
          </form>
        `;

        actionsEl.innerHTML = `
          <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বন্ধ করুন', 'Close'))}</button>
          <button type="submit" form="qs-form" class="btn btn-primary">${escapeHtml(activeTab === 'single' ? L(lang, 'শিক্ষার্থী যোগ করুন', 'Add Student') : L(lang, 'তালিকা সংরক্ষণ করুন', 'Import Students'))}</button>
        `;

        actionsEl.querySelector('[data-modal-close]')?.addEventListener('click', close);

        bodyEl.querySelectorAll('[data-qs-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeTab = btn.getAttribute('data-qs-tab');
            renderTabs();
          });
        });

        const classSel = bodyEl.querySelector('#qs-class');
        const secSel = bodyEl.querySelector('#qs-section');
        classSel?.addEventListener('change', () => {
          const secs = sectionsForClass(classSel.value);
          if (secSel) {
            secSel.innerHTML = `
              <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— Any section —'))}</option>
              ${secs.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
            `;
          }
        });

        bodyEl.querySelector('#qs-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const errEl = bodyEl.querySelector('#qs-error');
          if (errEl) errEl.hidden = true;
          const scope = {
            academicYearId: defaultYearId,
            classId: exam?.classId || classSel?.value || '',
            sectionId: secSel?.value || '',
            groupId: defaultGroupId,
          };

          try {
            if (activeTab === 'single') {
              await addQuickStudent({
                roll: bodyEl.querySelector('#qs-roll')?.value,
                nameBn: bodyEl.querySelector('#qs-name-bn')?.value,
                nameEn: bodyEl.querySelector('#qs-name-en')?.value,
                ...scope,
              });
              showToast(L(lang, 'শিক্ষার্থী সফলভাবে যোগ হয়েছে।', 'Student added.'), 'success');
              close();
            } else {
              const { parsed, errors } = parseQuickStudentLines(bodyEl.querySelector('#qs-bulk')?.value);
              if (parsed.length === 0) {
                throw new Error(errors[0] || L(lang, 'সঠিক ফরম্যাটে রোল ও নাম লিখুন।', 'Enter valid roll and name lines.'));
              }
              const res = await addBulkQuickStudents(parsed, scope);
              showToast(
                L(
                  lang,
                  `${res.added} জন শিক্ষার্থী যোগ হয়েছে${res.skipped ? ` (${res.skipped} জন ডুপ্লিকেট বাদ)` : ''}।`,
                  `Added ${res.added} student(s)${res.skipped ? ` (${res.skipped} duplicate skipped)` : ''}.`,
                ),
                'success',
              );
              close();
            }
            await renderMarksEntryModule(container, { reloadDb: true, preserveDrafts: true });
          } catch (err) {
            if (errEl) {
              errEl.textContent = getErrText(err, lang);
              errEl.hidden = false;
            }
          }
        });
      };

      renderTabs();
    },
  });
}

function updateRowDomAndStats(container, rowKey, examSubject, gradingSystem, studentsOrSubjects, allStudentsMode = false) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const draft = draftByKey.get(rowKey) || draftFromRecord(null);
  const ev = evaluateMarkEntry({ ...draft, examSubject, gradingSystem });

  const tr = container.querySelector(`tr[data-row-key="${CSS.escape(rowKey)}"]`);
  if (tr) {
    tr.classList.toggle('is-dirty', dirtyKeys.has(rowKey));
    tr.classList.toggle('is-invalid-row', !ev.valid);
    tr.classList.toggle('is-absent-row', ev.status === 'absent');
    tr.classList.toggle('is-exempt-row', ev.status === 'exempt');

    // Update field invalid rings
    tr.querySelectorAll('.mk-num-input').forEach((inp) => {
      const f = inp.getAttribute('data-field');
      inp.classList.toggle('is-invalid', Boolean(ev.fieldErrors[f]));
      inp.disabled = ev.status !== 'present';
    });

    const totalCell = tr.querySelector('[data-cell="total"]');
    const pctCell = tr.querySelector('[data-cell="pct"]');
    const gradeCell = tr.querySelector('[data-cell="grade"]');
    const gpCell = tr.querySelector('[data-cell="gp"]');
    const statusCell = tr.querySelector('[data-cell="status"]');
    const errLine = tr.querySelector('[data-cell="err"]');

    if (totalCell) totalCell.textContent = ev.total !== null ? formatNumber(ev.total, numFmt) : '—';
    if (pctCell) pctCell.textContent = ev.percentage !== null ? `${formatNumber(ev.percentage, numFmt)}%` : '—';
    const noLabel = getNoMarkDisplayLabel(state.prefs, lang);
    if (gradeCell) {
      gradeCell.innerHTML = `<span class="mk-grade-badge ${gradeBadgeClass(ev)}">${escapeHtml(gradeDisplayText(ev, lang, noLabel))}</span>`;
    }
    if (gpCell) gpCell.textContent = ev.gp !== null ? Number(ev.gp).toFixed(2) : '—';
    if (statusCell) statusCell.innerHTML = statusPillHtml(ev, lang, noLabel);
    if (errLine) {
      errLine.textContent = ev.errors[0] || '';
      errLine.hidden = ev.errors.length === 0;
    }

    tr.querySelectorAll('[data-status-btn]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-status-btn') === draft.status);
    });
  }

  // Recompute KPIs or student totals
  if (!allStudentsMode) {
    const evals = studentsOrSubjects.map((stu) => {
      const d = draftByKey.get(stu.id) || draftFromRecord(null);
      return evaluateMarkEntry({ ...d, examSubject, gradingSystem });
    });
    const stats = computeEntryStats(evals);
    const kpiHost = container.querySelector('#mk-kpi-host');
    if (kpiHost) kpiHost.innerHTML = renderKpiStripHtml(stats, lang, numFmt);
    renderStickySaveBar(container, lang, numFmt, stats.invalidCount, false);
  } else {
    const items = studentsOrSubjects.map((esub) => {
      const d = draftByKey.get(esub.id) || draftFromRecord(null);
      return {
        examSubject: esub,
        evaluation: evaluateMarkEntry({ ...d, examSubject: esub, gradingSystem }),
      };
    });
    const summary = computeStudentSummary(items);
    const invalidCount = items.filter((i) => !i.evaluation.valid).length;
    const summaryHost = container.querySelector('#mk-student-summary');
    if (summaryHost) {
      summaryHost.innerHTML = renderStudentSummaryFooter(summary, lang, numFmt);
    }
    renderStickySaveBar(container, lang, numFmt, invalidCount, false);
  }
}

function renderStudentSummaryFooter(summary, lang, numFmt) {
  const statusLabel = summary.status === 'pass'
    ? L(lang, 'উত্তীর্ণ', 'Passed')
    : summary.status === 'fail'
      ? L(lang, 'অকৃতকার্য', 'Failed')
      : summary.status === 'absent'
        ? L(lang, 'অনুপস্থিত', 'Absent')
        : L(lang, 'বাকি', 'Pending');

  return `
    <div class="mk-summary-strip">
      <div class="mk-summary-item">
        <span>${escapeHtml(L(lang, 'গণনাকৃত বিষয়', 'Counted Subjects'))}</span>
        <strong class="tabular-nums">${escapeHtml(formatNumber(summary.countedSubjects, numFmt))}</strong>
      </div>
      <div class="mk-summary-item">
        <span>${escapeHtml(L(lang, 'মোট প্রাপ্ত নম্বর', 'Total Obtained'))}</span>
        <strong class="tabular-nums">${escapeHtml(formatNumber(summary.totalObtained, numFmt))} / ${escapeHtml(formatNumber(summary.totalFull, numFmt))}</strong>
      </div>
      <div class="mk-summary-item">
        <span>${escapeHtml(L(lang, 'গড় শতকরা', 'Average %'))}</span>
        <strong class="tabular-nums">${escapeHtml(formatNumber(summary.percentage, numFmt))}%</strong>
      </div>
      <div class="mk-summary-item">
        <span>GPA</span>
        <strong class="tabular-nums">${escapeHtml(Number(summary.gpa).toFixed(2))}</strong>
      </div>
      <div class="mk-summary-item">
        <span>${escapeHtml(L(lang, 'ফলাফল', 'Status'))}</span>
        <span class="mk-pill ${summary.status === 'pass' ? 'is-pass' : summary.status === 'fail' ? 'is-fail' : summary.status === 'absent' ? 'is-absent' : 'is-pending'}">${escapeHtml(statusLabel)}</span>
      </div>
    </div>
  `;
}

function attachKeyboardNav(tableEl) {
  tableEl?.addEventListener('keydown', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains('mk-num-input')) return;
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

    e.preventDefault();
    const field = input.getAttribute('data-field');
    const allInputs = Array.from(tableEl.querySelectorAll(`.mk-num-input[data-field="${field}"]:not(:disabled)`));
    const idx = allInputs.indexOf(input);
    if (idx < 0) return;
    const nextIdx = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
    const target = allInputs[nextIdx];
    if (target) {
      target.focus();
      target.select();
    }
  });
}

function bindGlobalSaveShortcut(container) {
  if (shortcutBound) return;
  shortcutBound = true;
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      const host = document.getElementById('mk-workspace-root');
      if (!host || !document.body.contains(host)) return;
      if (dirtyKeys.size === 0) return;
      e.preventDefault();
      handleSaveCurrent(container);
    }
  });
}

function renderSubjectGrid(container, ws, exam, examSubject, students, gradingSystem) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const isLocked = exam.status === 'locked';
  const useComponents = hasComponentMarks(examSubject);
  const components = useComponents ? getActiveComponents(examSubject) : [];

  const q = searchQuery.trim().toLowerCase();
  const evaluatedAll = students.map((stu) => {
    const draft = draftByKey.get(stu.id) || draftFromRecord(null);
    const ev = evaluateMarkEntry({ ...draft, examSubject, gradingSystem });
    return { stu, draft, ev };
  });

  const stats = computeEntryStats(evaluatedAll.map((x) => x.ev));
  const visible = evaluatedAll.filter(({ stu, ev }) => {
    if (!matchesSearch(stu, q)) return false;
    if (statusFilter === 'pending') return ev.status === 'present' && ev.isEmpty;
    if (statusFilter === 'entered') return !ev.isEmpty && ev.valid;
    if (statusFilter === 'failed') return ev.status === 'present' && !ev.isEmpty && ev.valid && !ev.passed;
    if (statusFilter === 'absent') return ev.status === 'absent' || ev.status === 'exempt';
    return true;
  });

  const bodyHost = container.querySelector('#mk-grid-host');
  if (!bodyHost) return;

  const kpiHost = container.querySelector('#mk-kpi-host');
  if (kpiHost) kpiHost.innerHTML = renderKpiStripHtml(stats, lang, numFmt);

  if (students.length === 0) {
    bodyHost.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো কোনো শিক্ষার্থী যোগ করা হয়নি', 'No students added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'নম্বর এন্ট্রি শুরু করতে নিচের বাটন থেকে একজন করে অথবা একসাথে অনেক শিক্ষার্থী পেস্ট করে যোগ করুন।', 'Add students individually or paste a list of Roll & Name to start entering marks right away.'))}</div>
          <button type="button" class="btn btn-primary" id="mk-empty-add-stu">+ ${escapeHtml(L(lang, 'শিক্ষার্থী যোগ করুন', 'Add Students'))}</button>
        </div>
      </div>
    `;
    bodyHost.querySelector('#mk-empty-add-stu')?.addEventListener('click', () => openQuickStudentModal(container, ws, exam));
    renderStickySaveBar(container, lang, numFmt, 0, isLocked);
    return;
  }

  bodyHost.innerHTML = `
    <div class="card mk-grid-card">
      <div class="mk-toolbar no-print">
        <div class="mk-search-wrap">
          <input id="mk-search" class="form-input mk-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(L(lang, 'রোল বা নাম দিয়ে খুঁজুন...', 'Search by roll or name...'))}" />
        </div>
        <div class="mk-filter-pills" role="group" aria-label="Filter rows">
          ${[
            ['all', L(lang, 'সকল', 'All')],
            ['pending', L(lang, 'বাকি', 'Pending')],
            ['entered', L(lang, 'সম্পন্ন', 'Entered')],
            ['failed', L(lang, 'ফেল', 'Failed')],
            ['absent', L(lang, 'অনু./No', 'Ab/No')],
          ].map(([key, label]) => `
            <button type="button" class="mk-filter-btn ${statusFilter === key ? 'is-active' : ''}" data-mk-filter="${key}">${escapeHtml(label)}</button>
          `).join('')}
        </div>
        <span class="mk-kbd-hint">${escapeHtml(L(lang, 'Enter → পরের সারি · Ctrl+S → সেভ', 'Enter → Next row · Ctrl+S → Save'))}</span>
      </div>

      ${visible.length === 0 ? `
        <div class="empty-state" style="padding: 36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই ফিল্টারে কোনো শিক্ষার্থী নেই', 'No students match this filter'))}</div>
        </div>
      ` : `
        <div class="table-wrap mk-table-wrap">
          <table class="data-table mk-table" id="mk-subject-table">
            <thead>
              <tr>
                <th class="col-roll">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                ${useComponents
                  ? components.map((c) => `
                    <th class="col-num mk-input-col">${escapeHtml(L(lang, c.bn, c.en))} <span class="mk-max-hint">(${escapeHtml(formatNumber(c.max, numFmt))})</span></th>
                  `).join('')
                  : `<th class="col-num mk-input-col">${escapeHtml(L(lang, 'প্রাপ্ত নম্বর', 'Marks'))} <span class="mk-max-hint">(${escapeHtml(formatNumber(examSubject.fullMarks, numFmt))})</span></th>`
                }
                <th class="no-print col-center">${escapeHtml(L(lang, 'অবস্থা', 'Attendance'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'মোট', 'Total'))}</th>
                <th class="col-num">%</th>
                <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
                <th class="col-num">GP</th>
                <th class="col-center">${escapeHtml(L(lang, 'ফলাফল', 'Result'))}</th>
              </tr>
            </thead>
            <tbody>
              ${visible.map(({ stu, draft, ev }) => `
                <tr
                  data-row-key="${escapeHtml(stu.id)}"
                  class="${dirtyKeys.has(stu.id) ? 'is-dirty' : ''} ${!ev.valid ? 'is-invalid-row' : ''} ${ev.status === 'absent' ? 'is-absent-row' : ''} ${ev.status === 'exempt' ? 'is-exempt-row' : ''}"
                >
                  <td class="col-roll tabular-nums mk-sc-roll" data-label="${escapeHtml(L(lang, 'রোল', 'Roll'))}"><strong>${escapeHtml(formatNumber(stu.roll, numFmt).replace(/,/g, ''))}</strong></td>
                  <td class="mk-name-cell mk-sc-name">
                    <div class="mk-student-name">${escapeHtml(displayEntityName(stu, lang))}</div>
                    <div class="mk-row-error" data-cell="err" ${ev.errors.length ? '' : 'hidden'}>${escapeHtml(ev.errors[0] || '')}</div>
                  </td>
                  ${useComponents
                    ? components.map((c) => `
                      <td class="col-num mk-input-col mk-sc-input ${components.length === 1 ? 'mk-sc-input-full' : components.length === 2 ? 'mk-sc-input-half' : ''}" data-label="${escapeHtml(`${L(lang, c.bn, c.en)} (${formatNumber(c.max, numFmt)})`)}">
                        <input
                          type="text"
                          inputmode="decimal"
                          autocomplete="off"
                          class="form-input mk-num-input ${ev.fieldErrors[c.key] ? 'is-invalid' : ''}"
                          data-row-key="${escapeHtml(stu.id)}"
                          data-field="${c.key}"
                          value="${escapeHtml(draft[c.key] ?? '')}"
                          placeholder="0–${escapeHtml(String(c.max))}"
                          ${isLocked || draft.status !== 'present' ? 'disabled' : ''}
                          aria-label="${escapeHtml(`${displayEntityName(stu, lang)} ${c.en}`)}"
                        />
                      </td>
                    `).join('')
                    : `
                      <td class="col-num mk-input-col mk-sc-input mk-sc-input-full" data-label="${escapeHtml(`${L(lang, 'প্রাপ্ত নম্বর', 'Marks')} (${formatNumber(examSubject.fullMarks, numFmt)})`)}">
                        <input
                          type="text"
                          inputmode="decimal"
                          autocomplete="off"
                          class="form-input mk-num-input ${ev.fieldErrors.directTotal ? 'is-invalid' : ''}"
                          data-row-key="${escapeHtml(stu.id)}"
                          data-field="directTotal"
                          value="${escapeHtml(draft.directTotal ?? '')}"
                          placeholder="0–${escapeHtml(String(examSubject.fullMarks))}"
                          ${isLocked || draft.status !== 'present' ? 'disabled' : ''}
                          aria-label="${escapeHtml(`${displayEntityName(stu, lang)} marks`)}"
                        />
                      </td>
                    `
                  }
                  <td class="no-print col-center mk-sc-att" data-label="${escapeHtml(L(lang, 'অবস্থা', 'Attendance'))}">
                    <div class="mk-status-seg" role="group" aria-label="Status">
                      <button type="button" class="mk-seg-btn ${draft.status === 'present' ? 'is-active' : ''}" data-status-btn="present" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, 'উপস্থিত', 'Present'))}">${escapeHtml(L(lang, 'উপ', 'P'))}</button>
                      <button type="button" class="mk-seg-btn is-abs ${draft.status === 'absent' ? 'is-active' : ''}" data-status-btn="absent" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, 'অনুপস্থিত (Ab = অনু.)', 'Absent (Ab)'))}">${escapeHtml(L(lang, 'অনু.', 'Ab'))}</button>
                      <button type="button" class="mk-seg-btn is-ex ${draft.status === 'exempt' ? 'is-active' : ''}" data-status-btn="exempt" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, `No = ${getNoMarkDisplayLabel(state.prefs, lang)} (বাদ দিয়ে ফলাফল)`, `No = ${getNoMarkDisplayLabel(state.prefs, lang)} (Excluded)`))}">${escapeHtml('No')}</button>
                    </div>
                  </td>
                  <td class="col-num tabular-nums mk-sc-stat" data-label="${escapeHtml(L(lang, 'মোট', 'Total'))}" data-cell="total"><strong>${ev.total !== null ? escapeHtml(formatNumber(ev.total, numFmt)) : '—'}</strong></td>
                  <td class="col-num tabular-nums mk-sc-stat" data-label="%" data-cell="pct">${ev.percentage !== null ? `${escapeHtml(formatNumber(ev.percentage, numFmt))}%` : '—'}</td>
                  <td class="col-center mk-sc-stat" data-label="${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}" data-cell="grade"><span class="mk-grade-badge ${gradeBadgeClass(ev)}">${escapeHtml(gradeDisplayText(ev, lang))}</span></td>
                  <td class="col-num tabular-nums mk-sc-stat" data-label="GP" data-cell="gp">${ev.gp !== null ? escapeHtml(Number(ev.gp).toFixed(2)) : '—'}</td>
                  <td class="col-center mk-sc-stat" data-label="${escapeHtml(L(lang, 'ফলাফল', 'Result'))}" data-cell="status">${statusPillHtml(ev, lang)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;

  // Bind toolbar
  bodyHost.querySelector('#mk-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderSubjectGrid(container, ws, exam, examSubject, students, gradingSystem);
    const next = container.querySelector('#mk-search');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });

  bodyHost.querySelectorAll('[data-mk-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      statusFilter = btn.getAttribute('data-mk-filter');
      renderSubjectGrid(container, ws, exam, examSubject, students, gradingSystem);
    });
  });

  // Bind cell inputs (live update without rebuilding table!)
  const tableEl = bodyHost.querySelector('#mk-subject-table');
  attachKeyboardNav(tableEl);

  tableEl?.querySelectorAll('.mk-num-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      const rowKey = inp.getAttribute('data-row-key');
      const field = inp.getAttribute('data-field');
      const curr = draftByKey.get(rowKey) || draftFromRecord(null);
      curr[field] = inp.value;
      draftByKey.set(rowKey, curr);
      markRowDirty(rowKey);
      updateRowDomAndStats(container, rowKey, examSubject, gradingSystem, students, false);
    });
  });

  tableEl?.querySelectorAll('[data-status-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isLocked) return;
      const rowKey = btn.getAttribute('data-row-key');
      const nextStatus = btn.getAttribute('data-status-btn');
      const curr = draftByKey.get(rowKey) || draftFromRecord(null);
      curr.status = nextStatus;
      if (nextStatus !== 'present') {
        curr.written = '';
        curr.mcq = '';
        curr.practical = '';
        curr.directTotal = '';
        const tr = tableEl.querySelector(`tr[data-row-key="${CSS.escape(rowKey)}"]`);
        tr?.querySelectorAll('.mk-num-input').forEach((inp) => { inp.value = ''; });
      }
      draftByKey.set(rowKey, curr);
      markRowDirty(rowKey);
      updateRowDomAndStats(container, rowKey, examSubject, gradingSystem, students, false);
    });
  });

  renderStickySaveBar(container, lang, numFmt, stats.invalidCount, isLocked);
}

function attachMatrixKeyboardNav(tableEl) {
  tableEl?.addEventListener('keydown', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains('mk-matrix-input')) return;

    const rowIdx = Number(input.getAttribute('data-row-idx'));
    const colIdx = Number(input.getAttribute('data-col-idx'));
    let nextRow = rowIdx;
    let nextCol = colIdx;

    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextRow += 1;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextRow -= 1;
    } else if (e.key === 'ArrowRight') {
      const allSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (!allSelected && input.selectionEnd !== input.value.length) return;
      e.preventDefault();
      nextCol += 1;
    } else if (e.key === 'ArrowLeft') {
      const allSelected = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (!allSelected && input.selectionStart !== 0) return;
      e.preventDefault();
      nextCol -= 1;
    } else {
      return;
    }

    const target = tableEl.querySelector(`.mk-matrix-input[data-row-idx="${nextRow}"][data-col-idx="${nextCol}"]:not(:disabled)`);
    if (target) {
      target.focus();
      target.select();
    }
  });
}

function updateMatrixStatsAndBar(container, students, examSubjects, gradingSystem, lang, numFmt, isLocked) {
  const { totalCells, filledCells, invalidCells } = getMatrixProgressStats(students, examSubjects, gradingSystem);
  const progressEl = container.querySelector('#mk-matrix-progress');
  if (progressEl) {
    progressEl.textContent = L(
      lang,
      `${formatNumber(students.length, numFmt)} জন শিক্ষার্থী · ${formatNumber(examSubjects.length, numFmt)}টি বিষয় · ${formatNumber(filledCells, numFmt)}/${formatNumber(totalCells, numFmt)} এন্ট্রি`,
      `${formatNumber(students.length, numFmt)} students · ${formatNumber(examSubjects.length, numFmt)} subjects · ${formatNumber(filledCells, numFmt)}/${formatNumber(totalCells, numFmt)} entered`,
    );
  }
  const errBanner = container.querySelector('#mk-matrix-err-banner');
  if (errBanner) {
    errBanner.hidden = invalidCells === 0;
    errBanner.textContent = L(
      lang,
      `${formatNumber(invalidCells, numFmt)}টি ঘরে ভুল নম্বর আছে — লাল ঘরগুলো সংশোধন করুন।`,
      `${formatNumber(invalidCells, numFmt)} invalid cell(s) — fix highlighted cells before saving.`,
    );
  }
  renderStickySaveBar(container, lang, numFmt, invalidCells, isLocked);
}

function renderClassMatrixSheet(container, ws, exam, examSubjects, students, gradingSystem) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const isLocked = exam.status === 'locked';

  const kpiHost = container.querySelector('#mk-kpi-host');
  if (kpiHost) kpiHost.innerHTML = '';

  const bodyHost = container.querySelector('#mk-grid-host');
  if (!bodyHost) return;

  if (students.length === 0) {
    bodyHost.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'নির্বাচিত শ্রেণিতে কোনো শিক্ষার্থী নেই', 'No students found in this class'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'এই শ্রেণির সকল শিক্ষার্থীর তালিকা ও নম্বর এন্ট্রি করতে প্রথমে শিক্ষার্থী যোগ করুন অথবা অন্য শ্রেণি নির্বাচন করুন।', 'Add students to this class or choose another class to start entering marks.'))}</div>
          <button type="button" class="btn btn-primary" id="mk-empty-add-stu">+ ${escapeHtml(L(lang, 'শিক্ষার্থী যোগ করুন', 'Add Students'))}</button>
        </div>
      </div>
    `;
    bodyHost.querySelector('#mk-empty-add-stu')?.addEventListener('click', () => openQuickStudentModal(container, ws, exam));
    renderStickySaveBar(container, lang, numFmt, 0, isLocked);
    return;
  }

  const existingMap = buildExistingMarkMapForMatrix(ws, exam, students, examSubjects);
  const q = searchQuery.trim().toLowerCase();
  const visibleStudents = students.filter((stu) => matchesSearch(stu, q));
  const { totalCells, filledCells, invalidCells } = getMatrixProgressStats(students, examSubjects, gradingSystem);
  const effectiveClassId = exam.classId || filterClassId;
  const activeClassObj = effectiveClassId ? ws.classes.find((c) => c.id === effectiveClassId) : null;
  const activeClassLabel = activeClassObj ? displayEntityName(activeClassObj, lang) : L(lang, 'সকল শ্রেণি', 'All Classes');
  const activeSectionObj = filterSectionId ? ws.sections.find((s) => s.id === filterSectionId) : null;

  bodyHost.innerHTML = `
    <div class="card mk-grid-card">
      <div class="mk-matrix-head">
        <div class="mk-matrix-title-group">
          <div class="mk-matrix-title">${escapeHtml(activeClassLabel)}${activeSectionObj ? ` · ${escapeHtml(displayEntityName(activeSectionObj, lang))}` : ''}</div>
          <div class="mk-matrix-progress tabular-nums" id="mk-matrix-progress">
            ${escapeHtml(L(
              lang,
              `${formatNumber(students.length, numFmt)} জন শিক্ষার্থী · ${formatNumber(examSubjects.length, numFmt)}টি বিষয় · ${formatNumber(filledCells, numFmt)}/${formatNumber(totalCells, numFmt)} এন্ট্রি`,
              `${formatNumber(students.length, numFmt)} students · ${formatNumber(examSubjects.length, numFmt)} subjects · ${formatNumber(filledCells, numFmt)}/${formatNumber(totalCells, numFmt)} entered`,
            ))}
          </div>
        </div>
        <div class="mk-matrix-actions no-print">
          <input id="mk-matrix-search" class="form-input mk-search-input mk-matrix-search" type="search" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(L(lang, 'রোল বা নাম খুঁজুন...', 'Search roll or name...'))}" />
          <button type="button" class="btn btn-primary btn-sm" id="mk-matrix-save-btn" ${isLocked || isSaving || dirtyKeys.size === 0 || invalidCells > 0 ? 'disabled' : ''}>
            ${icon('check', 'icon-sm')}
            ${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Marks'))}
          </button>
        </div>
      </div>

      <div class="mk-matrix-hint-bar no-print">
        <span>${escapeHtml(L(
          lang,
          `বাংলা/ইংরেজি সংখ্যা লিখুন · Ab = অনু. · No = ${getNoMarkDisplayLabel(state.prefs, lang)} (বাদ দিয়ে ফলাফল) · ফাঁকা রাখলে নম্বর মুছে যাবে`,
          `Type Bengali or English digits · Ab = Absent · No = ${getNoMarkDisplayLabel(state.prefs, lang)} (excluded from result) · Leave blank to clear`,
        ))}</span>
        <span class="mk-kbd-hint">${escapeHtml(L(lang, 'Enter/↓↑ পরের শিক্ষার্থী · ←→ পরের বিষয় · Ctrl+S সেভ', 'Enter/↓↑ Next student · ←→ Next subject · Ctrl+S Save'))}</span>
      </div>

      <div id="mk-matrix-err-banner" class="mk-matrix-err-banner no-print" ${invalidCells > 0 ? '' : 'hidden'}>
        ${escapeHtml(L(
          lang,
          `${formatNumber(invalidCells, numFmt)}টি ঘরে ভুল নম্বর আছে — লাল ঘরগুলো সংশোধন করুন।`,
          `${formatNumber(invalidCells, numFmt)} invalid cell(s) — fix highlighted cells before saving.`,
        ))}
      </div>

      ${visibleStudents.length === 0 ? `
        <div class="empty-state" style="padding: 36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই খোঁজে কোনো শিক্ষার্থী নেই', 'No matching students found'))}</div>
        </div>
      ` : `
        <div class="mk-matrix-wrap">
          <table class="mk-matrix-table" id="mk-matrix-table">
            <thead>
              <tr>
                <th class="mk-m-sticky mk-m-roll">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th class="mk-m-sticky mk-m-name">${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                ${examSubjects.map((esub) => {
                  const isHifzNo = String(esub.hifz || '').toUpperCase() === 'NO';
                  return `
                    <th class="mk-m-subj" title="${escapeHtml(`${esub.subjectName} (${L(lang, 'পূর্ণমান', 'Full')}: ${esub.fullMarks}, ${L(lang, 'পাস', 'Pass')}: ${esub.passMarks})`)}">
                      <div class="mk-m-subj-name">${escapeHtml(esub.subjectName)}</div>
                      <div class="mk-m-subj-max tabular-nums">(${escapeHtml(formatNumber(esub.fullMarks, numFmt))})${isHifzNo ? ` · ${escapeHtml(L(lang, 'বাদ', 'Excl'))}` : ''}</div>
                    </th>
                  `;
                }).join('')}
                <th class="mk-m-sum">${escapeHtml(L(lang, 'মোট', 'Total'))}</th>
                <th class="mk-m-sum">GPA</th>
                <th class="mk-m-status">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
              </tr>
            </thead>
            <tbody>
              ${visibleStudents.map((stu, rIdx) => {
                const rowSummary = computeMatrixRowSummary(stu, examSubjects, gradingSystem);
                const statusClass = rowSummary.status === 'pass'
                  ? 'is-pass'
                  : rowSummary.status === 'fail'
                    ? 'is-fail'
                    : rowSummary.status === 'absent'
                      ? 'is-absent'
                      : 'is-pending';
                const formattedRoll = formatNumber(stu.roll, numFmt).replace(/,/g, '');
                return `
                  <tr data-m-row="${escapeHtml(stu.id)}">
                    <td class="mk-m-sticky mk-m-roll tabular-nums">${escapeHtml(formattedRoll.length === 1 && /^\d$/.test(String(stu.roll)) ? `${lang === 'bn' ? '০' : '0'}${formattedRoll}` : formattedRoll)}</td>
                    <td class="mk-m-sticky mk-m-name" title="${escapeHtml(displayEntityName(stu, lang))}">${escapeHtml(displayEntityName(stu, lang))}</td>
                    ${examSubjects.map((esub, cIdx) => {
                      const k = matrixKey(stu.id, esub.id);
                      const rawValue = draftByKey.get(k) ?? '';
                      const { evaluation: ev } = evaluateMatrixCell({ rawValue, examSubject: esub, gradingSystem });
                      const dirty = dirtyKeys.has(k);
                      const existingRec = existingMap.get(k);
                      const compTip = !dirty ? buildComponentTooltip(existingRec, lang) : '';
                      const noLabel = getNoMarkDisplayLabel(state.prefs, lang);
                      const cellTip = !ev.valid
                        ? (ev.errors[0] || '')
                        : ev.status === 'exempt'
                          ? L(lang, `No = ${noLabel} (এই বিষয়টি বাদ দিয়ে বাকিগুলোর ফলাফল হবে)`, `No = ${noLabel} (excluded from result)`)
                          : ev.status === 'absent'
                            ? L(lang, 'Ab = অনু. (অনুপস্থিত)', 'Ab = Absent')
                            : (compTip || `${L(lang, 'পূর্ণমান', 'Full')}: ${esub.fullMarks}`);
                      const cellCls = [
                        'mk-m-cell',
                        dirty ? 'is-dirty' : '',
                        !ev.valid ? 'is-invalid' : '',
                        ev.valid && ev.status === 'absent' ? 'is-absent' : '',
                        ev.valid && ev.status === 'exempt' ? 'is-exempt' : '',
                        ev.valid && !ev.isEmpty && ev.status === 'present' && !ev.passed ? 'is-fail' : '',
                      ].filter(Boolean).join(' ');
                      return `
                        <td class="${cellCls}" data-m-cell="${escapeHtml(k)}" title="${escapeHtml(cellTip)}">
                          <input
                            type="text"
                            autocomplete="off"
                            class="mk-matrix-input"
                            data-m-key="${escapeHtml(k)}"
                            data-row-id="${escapeHtml(stu.id)}"
                            data-sub-id="${escapeHtml(esub.id)}"
                            data-row-idx="${rIdx}"
                            data-col-idx="${cIdx}"
                            value="${escapeHtml(rawValue)}"
                            ${isLocked ? 'disabled' : ''}
                            aria-label="${escapeHtml(`${displayEntityName(stu, lang)} — ${esub.subjectName}`)}"
                          />
                        </td>
                      `;
                    }).join('')}
                    <td class="mk-m-sum tabular-nums" data-m-total="${escapeHtml(stu.id)}">${rowSummary.countedSubjects > 0 ? escapeHtml(formatNumber(rowSummary.totalObtained, numFmt)) : '—'}</td>
                    <td class="mk-m-sum tabular-nums" data-m-gpa="${escapeHtml(stu.id)}">${rowSummary.countedSubjects > 0 ? escapeHtml(Number(rowSummary.gpa).toFixed(2)) : '—'}</td>
                    <td class="mk-m-status" data-m-status="${escapeHtml(stu.id)}"><span class="mk-pill ${statusClass}">${escapeHtml(matrixStatusText(rowSummary.status, lang))}</span></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;

  bodyHost.querySelector('#mk-matrix-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderClassMatrixSheet(container, ws, exam, examSubjects, students, gradingSystem);
    const next = container.querySelector('#mk-matrix-search');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });

  bodyHost.querySelector('#mk-matrix-save-btn')?.addEventListener('click', () => {
    handleSaveCurrent(container);
  });

  const tableEl = bodyHost.querySelector('#mk-matrix-table');
  attachMatrixKeyboardNav(tableEl);

  tableEl?.querySelectorAll('.mk-matrix-input').forEach((inp) => {
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('input', () => {
      const k = inp.getAttribute('data-m-key');
      const stuId = inp.getAttribute('data-row-id');
      const subId = inp.getAttribute('data-sub-id');
      const stu = students.find((s) => s.id === stuId);
      const esub = examSubjects.find((m) => m.id === subId);
      if (!k || !stu || !esub) return;

      const rawValue = inp.value;
      draftByKey.set(k, rawValue);
      markMatrixCellDirty(k);

      const { evaluation: ev } = evaluateMatrixCell({ rawValue, examSubject: esub, gradingSystem });
      const td = inp.closest('td');
      if (td) {
        const dirty = dirtyKeys.has(k);
        td.classList.toggle('is-dirty', dirty);
        td.classList.toggle('is-invalid', !ev.valid);
        td.classList.toggle('is-absent', ev.valid && ev.status === 'absent');
        td.classList.toggle('is-exempt', ev.valid && ev.status === 'exempt');
        td.classList.toggle('is-fail', ev.valid && !ev.isEmpty && ev.status === 'present' && !ev.passed);
        const noLabel = getNoMarkDisplayLabel(state.prefs, lang);
        td.title = !ev.valid
          ? (ev.errors[0] || '')
          : ev.status === 'exempt'
            ? L(lang, `No = ${noLabel} (এই বিষয়টি বাদ দিয়ে বাকিগুলোর ফলাফল হবে)`, `No = ${noLabel} (excluded from result)`)
            : ev.status === 'absent'
              ? L(lang, 'Ab = অনু. (অনুপস্থিত)', 'Ab = Absent')
              : `${L(lang, 'পূর্ণমান', 'Full')}: ${esub.fullMarks}`;
      }

      const rowSummary = computeMatrixRowSummary(stu, examSubjects, gradingSystem);
      const totalEl = tableEl.querySelector(`[data-m-total="${CSS.escape(stu.id)}"]`);
      const gpaEl = tableEl.querySelector(`[data-m-gpa="${CSS.escape(stu.id)}"]`);
      const statusEl = tableEl.querySelector(`[data-m-status="${CSS.escape(stu.id)}"]`);
      if (totalEl) totalEl.textContent = rowSummary.countedSubjects > 0 ? formatNumber(rowSummary.totalObtained, numFmt) : '—';
      if (gpaEl) gpaEl.textContent = rowSummary.countedSubjects > 0 ? Number(rowSummary.gpa).toFixed(2) : '—';
      if (statusEl) {
        const statusClass = rowSummary.status === 'pass'
          ? 'is-pass'
          : rowSummary.status === 'fail'
            ? 'is-fail'
            : rowSummary.status === 'absent'
              ? 'is-absent'
              : 'is-pending';
        statusEl.innerHTML = `<span class="mk-pill ${statusClass}">${escapeHtml(matrixStatusText(rowSummary.status, lang))}</span>`;
      }

      updateMatrixStatsAndBar(container, students, examSubjects, gradingSystem, lang, numFmt, isLocked);
    });
  });

  renderStickySaveBar(container, lang, numFmt, invalidCells, isLocked);
}

export async function renderMarksEntryModule(container, { reloadDb = true, preserveDrafts = false } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const instName = getInstitutionDisplayName(state.institution, lang, state.prefs.instDisplay);

  if (reloadDb || !cachedWs) {
    cachedWs = await loadMarksWorkspace();
  }
  const ws = cachedWs;
  const exam = getSelectedExam(ws);
  const examSubjects = exam ? getExamSubjects(ws, exam) : [];
  const gradingSystem = exam ? getExamGradingSystem(ws, exam) : null;
  const students = exam ? getFilteredStudents(ws, exam) : [];

  if (examSubjects.length > 0 && !examSubjects.some((m) => m.id === selectedExamSubjectId)) {
    selectedExamSubjectId = examSubjects[0].id;
  }
  if (students.length > 0 && !students.some((s) => s.id === selectedStudentId)) {
    selectedStudentId = students[0].id;
  }

  const activeSubject = examSubjects.find((m) => m.id === selectedExamSubjectId) || null;

  if (!preserveDrafts) {
    if (entryMode === 'subject' && exam && activeSubject) {
      initSubjectDrafts(students, buildExistingMarkMapForSubject(ws, exam, activeSubject));
    } else if (entryMode === 'student' && exam && examSubjects.length > 0) {
      initMatrixDrafts(students, examSubjects, buildExistingMarkMapForMatrix(ws, exam, students, examSubjects));
    } else {
      clearDirtyState();
    }
  } else if (entryMode === 'subject' && exam && activeSubject) {
    const existingMap = buildExistingMarkMapForSubject(ws, exam, activeSubject);
    for (const stu of students) {
      if (!draftByKey.has(stu.id)) {
        const d = draftFromRecord(existingMap.get(stu.id));
        draftByKey.set(stu.id, d);
        baselineByKey.set(stu.id, serializeDraft(d));
      }
    }
  } else if (entryMode === 'student' && exam && examSubjects.length > 0) {
    const existingMap = buildExistingMarkMapForMatrix(ws, exam, students, examSubjects);
    for (const stu of students) {
      for (const esub of examSubjects) {
        const k = matrixKey(stu.id, esub.id);
        if (!draftByKey.has(k)) {
          const val = formatMatrixCellValue(existingMap.get(k));
          draftByKey.set(k, val);
          baselineByKey.set(k, val);
        }
      }
    }
  }

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const effectiveCls = exam?.classId || filterClassId;
    return !effectiveCls || s.classId === effectiveCls;
  });

  const isLocked = exam?.status === 'locked';
  const activeClassId = exam?.classId || filterClassId;
  const activeClassName = activeClassId ? (classMap.get(activeClassId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');

  container.innerHTML = `
    <div id="mk-workspace-root" class="stack-md">
      <div class="mk-print-header print-only">
        <h2>${escapeHtml(instName)}</h2>
        <p>${escapeHtml(exam ? displayEntityName(exam, lang) : '')}${activeSubject && entryMode === 'subject' ? ` · ${escapeHtml(activeSubject.subjectName)}` : (activeClassName ? ` · ${escapeHtml(activeClassName)}` : '')}</p>
      </div>

      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'নম্বর এন্ট্রি', 'Marks Entry'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'দ্রুত ও নির্ভুলভাবে বিষয়ভিত্তিক অথবা শ্রেণি অনুযায়ী সকল শিক্ষার্থীর তালিকা আকারে নম্বর এন্ট্রি ও সংরক্ষণ করুন।', 'Enter and validate marks rapidly by subject or across an entire class matrix with Bengali/English digits.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="mk-add-stu-btn" ${!exam ? 'disabled' : ''}>
            + ${escapeHtml(L(lang, 'শিক্ষার্থী যোগ', 'Add Student'))}
          </button>
          <button type="button" class="btn btn-outline" id="mk-print-btn" ${!exam || examSubjects.length === 0 ? 'disabled' : ''}>
            ${icon('fileText', 'icon-sm')}
            ${escapeHtml(L(lang, 'প্রিন্ট শিট', 'Print Sheet'))}
          </button>
        </div>
      </div>

      ${!exam ? `
        <div class="card">
          <div class="empty-state">
            <div class="empty-state-icon">${icon('clipboardList')}</div>
            <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো কোনো পরীক্ষা তৈরি করা হয়নি', 'No examination created yet'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'নম্বর এন্ট্রি শুরু করতে প্রথমে পরীক্ষা মেনু থেকে একটি পরীক্ষা তৈরি করুন এবং বিষয় যোগ করুন।', 'Create an examination and map its subjects first to begin marks entry.'))}</div>
            <button type="button" class="btn btn-primary" id="mk-goto-exams">${escapeHtml(L(lang, 'পরীক্ষা মেনুতে যান', 'Open Examinations'))}</button>
          </div>
        </div>
      ` : `
        <div class="card mk-selector-card no-print">
          <div class="mk-mode-tabs" role="tablist">
            <button type="button" class="mk-mode-tab ${entryMode === 'subject' ? 'is-active' : ''}" data-mk-mode="subject">
              ${icon('bookOpen', 'icon-sm')}
              ${escapeHtml(L(lang, 'বিষয়ভিত্তিক এন্ট্রি', 'Subject-wise Entry'))}
            </button>
            <button type="button" class="mk-mode-tab ${entryMode === 'student' ? 'is-active' : ''}" data-mk-mode="student">
              ${icon('users', 'icon-sm')}
              ${escapeHtml(L(lang, 'শিক্ষার্থীভিত্তিক এন্ট্রি', 'Student-wise Entry'))}
            </button>
          </div>

          <div class="mk-filter-grid">
            <div class="form-field">
              <label class="form-label" for="mk-exam-sel">${escapeHtml(L(lang, 'পরীক্ষা নির্বাচন', 'Examination'))}</label>
              <select id="mk-exam-sel" class="form-select">
                ${ws.exams.map((e) => {
                  const yr = yearMap.get(e.academicYearId) || '';
                  const cls = e.classId ? (classMap.get(e.classId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');
                  return `<option value="${escapeHtml(e.id)}" ${e.id === exam.id ? 'selected' : ''}>${escapeHtml(displayEntityName(e, lang))} (${escapeHtml(yr)} · ${escapeHtml(cls)})</option>`;
                }).join('')}
              </select>
            </div>

            ${entryMode === 'subject' ? `
              <div class="form-field">
                <label class="form-label" for="mk-subject-sel">${escapeHtml(L(lang, 'বিষয় নির্বাচন', 'Subject'))}</label>
                <select id="mk-subject-sel" class="form-select" ${examSubjects.length === 0 ? 'disabled' : ''}>
                  ${examSubjects.length === 0
                    ? `<option value="">${escapeHtml(L(lang, 'কোনো বিষয় যুক্ত নেই', 'No subjects mapped'))}</option>`
                    : examSubjects.map((m) => `
                      <option value="${escapeHtml(m.id)}" ${m.id === selectedExamSubjectId ? 'selected' : ''}>
                        ${escapeHtml(m.subjectName)} (${escapeHtml(formatNumber(m.fullMarks, numFmt))})
                      </option>
                    `).join('')
                  }
                </select>
              </div>
            ` : ''}

            ${!exam.classId && ws.classes.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="mk-class-sel">${escapeHtml(entryMode === 'student' ? L(lang, 'শ্রেণি নির্বাচন', 'Select Class') : L(lang, 'শ্রেণি ফিল্টার', 'Class Filter'))}</label>
                <select id="mk-class-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শ্রেণি —', '— All Classes —'))}</option>
                  ${ws.classes.map((c) => `
                    <option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>
                  `).join('')}
                </select>
              </div>
            ` : ''}

            ${sectionsForFilter.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="mk-section-sel">${escapeHtml(L(lang, 'শাখা ফিল্টার', 'Section Filter'))}</label>
                <select id="mk-section-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— All Sections —'))}</option>
                  ${sectionsForFilter.map((s) => `
                    <option value="${escapeHtml(s.id)}" ${filterSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>
                  `).join('')}
                </select>
              </div>
            ` : ''}
          </div>

          <div class="mk-context-strip">
            <span class="mk-ctx-item">
              ${icon('award', 'icon-sm')}
              <strong>${escapeHtml(displayEntityName(gradingSystem, lang))}</strong>
            </span>
            ${entryMode === 'student' ? `
              <span class="mk-ctx-item">
                ${icon('users', 'icon-sm')}
                <strong>${escapeHtml(activeClassName)}</strong>
              </span>
            ` : ''}
            ${entryMode === 'subject' && activeSubject ? `
              <span class="mk-ctx-item tabular-nums">
                ${escapeHtml(L(lang, 'পূর্ণমান:', 'Full:'))} <strong>${escapeHtml(formatNumber(activeSubject.fullMarks, numFmt))}</strong>
              </span>
              <span class="mk-ctx-item tabular-nums">
                ${escapeHtml(L(lang, 'পাস:', 'Pass:'))} <strong>${escapeHtml(formatNumber(activeSubject.passMarks, numFmt))}</strong>
              </span>
              ${String(activeSubject.hifz || '').toUpperCase() === 'NO' ? `
                <span class="mk-pill is-exempt">${escapeHtml(L(lang, 'হিফজ বাদ (মেধাক্রমে গণনা হবে না)', 'Hifz Excluded'))}</span>
              ` : ''}
            ` : ''}
          </div>

          <div class="mk-excel-bar">
            <div class="mk-excel-info">
              <span class="mk-excel-title">${escapeHtml(L(lang, 'Excel এর মাধ্যমে নম্বর এন্ট্রি', 'Excel Marks Entry'))}</span>
              <span class="mk-excel-desc">${escapeHtml(L(
                lang,
                `নমুনা ফাইল ডাউনলোড করে রোল অনুযায়ী নম্বর, Ab (অনু.) ও No (${getNoMarkDisplayLabel(state.prefs, lang)}) লিখে আপলোড করুন।`,
                `Download the sample .xlsx template, fill marks / Ab / No (${getNoMarkDisplayLabel(state.prefs, lang)}), then import.`,
              ))}</span>
            </div>
            <div class="mk-excel-actions">
              <input type="file" id="mk-excel-file-input" accept=".xlsx,.xls,.csv,.ods" hidden />
              <button type="button" class="btn btn-outline btn-sm mk-excel-btn" id="mk-excel-template-btn" ${examSubjects.length === 0 ? 'disabled' : ''}>
                ${icon('download', 'icon-sm')}
                ${escapeHtml(L(lang, 'নমুনা ডাউনলোড', 'Download Sample'))}
              </button>
              <button type="button" class="btn btn-primary btn-sm mk-excel-btn" id="mk-excel-import-btn" ${isLocked || examSubjects.length === 0 ? 'disabled' : ''}>
                ${icon('upload', 'icon-sm')}
                ${escapeHtml(L(lang, 'Excel ইমপোর্ট', 'Import Excel'))}
              </button>
            </div>
          </div>
        </div>

        ${isLocked ? `
          <div class="alert alert-warning no-print" role="status">
            <span class="alert-icon">${icon('lock', 'icon-sm')}</span>
            <div class="alert-body">
              <div class="alert-title">${escapeHtml(L(lang, 'এই পরীক্ষাটি লক করা আছে', 'This exam is locked'))}</div>
              <div>${escapeHtml(L(lang, 'লক থাকা অবস্থায় নম্বর পরিবর্তন করা যাবে না। পরিবর্তন করতে পরীক্ষা মেনু থেকে আনলক করুন।', 'Marks are read-only while locked. Unlock the exam from Examinations to edit.'))}</div>
            </div>
            <button type="button" class="btn btn-outline btn-sm" id="mk-goto-exams">${escapeHtml(L(lang, 'পরীক্ষা মেনু', 'Open Exams'))}</button>
          </div>
        ` : ''}

        ${examSubjects.length === 0 ? `
          <div class="card">
            <div class="empty-state">
              <div class="empty-state-icon">${icon('bookOpen')}</div>
              <div class="empty-state-title">${escapeHtml(L(lang, 'এই পরীক্ষায় এখনো কোনো বিষয় যুক্ত করা হয়নি', 'No subjects mapped to this exam'))}</div>
              <div class="empty-state-desc">${escapeHtml(L(lang, 'নম্বর এন্ট্রি করার আগে পরীক্ষা মেনুতে গিয়ে বিষয় ও পূর্ণমান নির্ধারণ করুন।', 'Map subjects and marks distribution in Examinations before entering marks.'))}</div>
              <button type="button" class="btn btn-primary" id="mk-goto-exams">${escapeHtml(L(lang, 'বিষয় যুক্ত করুন', 'Configure Subjects'))}</button>
            </div>
          </div>
        ` : `
          <div id="mk-kpi-host" class="no-print"></div>
          <div id="mk-grid-host"></div>
        `}
      `}

      <div id="mk-sticky-bar" class="mk-sticky-bar no-print" hidden></div>
    </div>
  `;

  bindGlobalSaveShortcut(container);

  container.querySelectorAll('#mk-goto-exams').forEach((btn) => {
    btn.addEventListener('click', () => navigate('exams'));
  });
  container.querySelector('#mk-add-stu-btn')?.addEventListener('click', () => openQuickStudentModal(container, ws, exam));
  container.querySelector('#mk-print-btn')?.addEventListener('click', () => window.print());

  container.querySelector('#mk-excel-template-btn')?.addEventListener('click', () => {
    handleDownloadExcelTemplate({ ws, exam, examSubjects, activeSubject, students, lang });
  });

  const excelFileInput = container.querySelector('#mk-excel-file-input');
  container.querySelector('#mk-excel-import-btn')?.addEventListener('click', () => {
    if (!excelFileInput || isLocked || examSubjects.length === 0) return;
    excelFileInput.value = '';
    excelFileInput.click();
  });
  excelFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleImportExcelFile({
      container,
      file,
      ws,
      exam,
      examSubjects,
      activeSubject,
      students,
      gradingSystem,
      lang,
      numFmt,
    });
    excelFileInput.value = '';
  });

  container.querySelectorAll('[data-mk-mode]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.getAttribute('data-mk-mode');
      if (next === entryMode) return;
      if (!(await confirmDiscardIfDirty(lang))) return;
      entryMode = next;
      statusFilter = 'all';
      searchQuery = '';
      renderMarksEntryModule(container, { reloadDb: false });
    });
  });

  container.querySelector('#mk-exam-sel')?.addEventListener('change', async (e) => {
    if (!(await confirmDiscardIfDirty(lang))) {
      e.target.value = selectedExamId;
      return;
    }
    selectedExamId = e.target.value;
    selectedExamSubjectId = '';
    selectedStudentId = '';
    filterClassId = '';
    filterSectionId = '';
    filterGroupId = '';
    renderMarksEntryModule(container, { reloadDb: false });
  });

  container.querySelector('#mk-subject-sel')?.addEventListener('change', async (e) => {
    if (!(await confirmDiscardIfDirty(lang))) {
      e.target.value = selectedExamSubjectId;
      return;
    }
    selectedExamSubjectId = e.target.value;
    renderMarksEntryModule(container, { reloadDb: false });
  });

  container.querySelector('#mk-class-sel')?.addEventListener('change', async (e) => {
    if (!(await confirmDiscardIfDirty(lang))) {
      e.target.value = filterClassId;
      return;
    }
    filterClassId = e.target.value;
    filterSectionId = '';
    selectedStudentId = '';
    renderMarksEntryModule(container, { reloadDb: false });
  });

  container.querySelector('#mk-section-sel')?.addEventListener('change', async (e) => {
    if (!(await confirmDiscardIfDirty(lang))) {
      e.target.value = filterSectionId;
      return;
    }
    filterSectionId = e.target.value;
    selectedStudentId = '';
    renderMarksEntryModule(container, { reloadDb: false });
  });

  if (exam && examSubjects.length > 0) {
    // Quietly warm up SheetJS in background so tapping Download Sample fires synchronously on mobile
    setTimeout(() => {
      preloadXlsx().catch(() => { /* fallback handles offline cold click */ });
    }, 120);

    if (entryMode === 'subject' && activeSubject) {
      renderSubjectGrid(container, ws, exam, activeSubject, students, gradingSystem);
    } else if (entryMode === 'student') {
      renderClassMatrixSheet(container, ws, exam, examSubjects, students, gradingSystem);
    }
  }
}
