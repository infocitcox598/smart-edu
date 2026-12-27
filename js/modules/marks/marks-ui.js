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
  saveStudentMarksBatch,
} from './marks-service.js';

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

function statusPillHtml(evalResult, lang) {
  if (!evalResult.valid) {
    return `<span class="mk-pill is-invalid">${escapeHtml(L(lang, 'ভুল', 'Invalid'))}</span>`;
  }
  if (evalResult.status === 'absent') {
    return `<span class="mk-pill is-absent">${escapeHtml(L(lang, 'অনুপস্থিত', 'Absent'))}</span>`;
  }
  if (evalResult.status === 'exempt') {
    return `<span class="mk-pill is-exempt">${escapeHtml(L(lang, 'অব্যাহতি', 'Exempt'))}</span>`;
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

async function confirmDiscardIfDirty(lang) {
  if (dirtyKeys.size === 0) return true;
  return confirmDialog({
    title: L(lang, 'অসংরক্ষিত পরিবর্তন বাতিল করবেন?', 'Discard unsaved changes?'),
    message: L(
      lang,
      `আপনার ${dirtyKeys.size}টি সারির নম্বর এখনো সংরক্ষণ করা হয়নি। পরিবর্তন করলে এগুলো হারিয়ে যাবে।`,
      `You have ${dirtyKeys.size} unsaved row(s). Switching now will discard them.`,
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

function initStudentDrafts(examSubjects, existingMap) {
  clearDirtyState();
  for (const esub of examSubjects) {
    const existing = existingMap.get(esub.id) || (esub.subjectId ? existingMap.get(esub.subjectId) : null);
    const draft = draftFromRecord(existing);
    draftByKey.set(esub.id, draft);
    baselineByKey.set(esub.id, serializeDraft(draft));
  }
}

function getInvalidCountForCurrent(examSubjectsOrSubject, studentsOrStudent, gradingSystem) {
  let invalid = 0;
  if (entryMode === 'subject' && examSubjectsOrSubject && Array.isArray(studentsOrStudent)) {
    for (const stu of studentsOrStudent) {
      const d = draftByKey.get(stu.id) || draftFromRecord(null);
      const ev = evaluateMarkEntry({ ...d, examSubject: examSubjectsOrSubject, gradingSystem });
      if (!ev.valid) invalid += 1;
    }
  } else if (entryMode === 'student' && Array.isArray(examSubjectsOrSubject)) {
    for (const esub of examSubjectsOrSubject) {
      const d = draftByKey.get(esub.id) || draftFromRecord(null);
      const ev = evaluateMarkEntry({ ...d, examSubject: esub, gradingSystem });
      if (!ev.valid) invalid += 1;
    }
  }
  return invalid;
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
          <span class="exam-kpi-label">${escapeHtml(L(lang, 'অনুপস্থিত / অব্যাহতি', 'Absent / Exempt'))}</span>
          <span class="kpi-icon">${icon('clock', 'icon-sm')}</span>
        </div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(stats.absentCount + stats.exemptCount, numFmt))}</div>
        <div class="exam-kpi-meta tabular-nums">${escapeHtml(L(lang, `অনু: ${formatNumber(stats.absentCount, numFmt)} · অব্যা: ${formatNumber(stats.exemptCount, numFmt)}`, `Abs: ${formatNumber(stats.absentCount, numFmt)} · Ex: ${formatNumber(stats.exemptCount, numFmt)}`))}</div>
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

  bar.hidden = false;
  bar.classList.toggle('has-error', invalidCount > 0);
  bar.innerHTML = `
    <div class="mk-sticky-info">
      <span class="mk-dirty-dot ${invalidCount > 0 ? 'is-error' : ''}"></span>
      <span>
        ${invalidCount > 0
          ? escapeHtml(L(lang, `${formatNumber(invalidCount, numFmt)}টি সারিতে ভুল নম্বর আছে — সংরক্ষণের আগে ঠিক করুন`, `${formatNumber(invalidCount, numFmt)} invalid row(s) — fix before saving`))
          : escapeHtml(L(lang, `অসংরক্ষিত পরিবর্তন: ${formatNumber(dirtyKeys.size, numFmt)}টি সারি`, `Unsaved changes: ${formatNumber(dirtyKeys.size, numFmt)} row(s)`))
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
  if (saveBtn) saveBtn.disabled = true;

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
      const stu = students.find((s) => s.id === selectedStudentId);
      const existingMap = buildExistingMarkMapForStudent(cachedWs, exam, stu);
      const items = examSubjects.map((esub) => ({
        examSubject: esub,
        existingRecord: existingMap.get(esub.id) || (esub.subjectId ? existingMap.get(esub.subjectId) : null),
        ...(draftByKey.get(esub.id) || draftFromRecord(null)),
      }));
      const res = await saveStudentMarksBatch({ exam, student: stu, items, gradingSystem });
      showToast(
        L(
          lang,
          `${res.saved}টি বিষয়ের নম্বর সংরক্ষণ হয়েছে।`,
          `Saved marks for ${res.saved} subject(s).`,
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
    if (gradeCell) {
      gradeCell.innerHTML = `<span class="mk-grade-badge ${gradeBadgeClass(ev)}">${escapeHtml(ev.grade)}</span>`;
    }
    if (gpCell) gpCell.textContent = ev.gp !== null ? Number(ev.gp).toFixed(2) : '—';
    if (statusCell) statusCell.innerHTML = statusPillHtml(ev, lang);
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
            ['absent', L(lang, 'অনু/অব্যা', 'Abs/Ex')],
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
                  <td class="col-roll tabular-nums"><strong>${escapeHtml(formatNumber(stu.roll, numFmt).replace(/,/g, ''))}</strong></td>
                  <td class="mk-name-cell">
                    <div class="mk-student-name">${escapeHtml(displayEntityName(stu, lang))}</div>
                    <div class="mk-row-error" data-cell="err" ${ev.errors.length ? '' : 'hidden'}>${escapeHtml(ev.errors[0] || '')}</div>
                  </td>
                  ${useComponents
                    ? components.map((c) => `
                      <td class="col-num mk-input-col">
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
                      <td class="col-num mk-input-col">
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
                  <td class="no-print col-center">
                    <div class="mk-status-seg" role="group" aria-label="Status">
                      <button type="button" class="mk-seg-btn ${draft.status === 'present' ? 'is-active' : ''}" data-status-btn="present" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, 'উপস্থিত', 'Present'))}">${escapeHtml(L(lang, 'উপ', 'P'))}</button>
                      <button type="button" class="mk-seg-btn is-abs ${draft.status === 'absent' ? 'is-active' : ''}" data-status-btn="absent" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, 'অনুপস্থিত', 'Absent'))}">${escapeHtml(L(lang, 'অনু', 'A'))}</button>
                      <button type="button" class="mk-seg-btn is-ex ${draft.status === 'exempt' ? 'is-active' : ''}" data-status-btn="exempt" data-row-key="${escapeHtml(stu.id)}" ${isLocked ? 'disabled' : ''} title="${escapeHtml(L(lang, 'অব্যাহতি', 'Exempt'))}">${escapeHtml(L(lang, 'অব্যা', 'E'))}</button>
                    </div>
                  </td>
                  <td class="col-num tabular-nums" data-cell="total"><strong>${ev.total !== null ? escapeHtml(formatNumber(ev.total, numFmt)) : '—'}</strong></td>
                  <td class="col-num tabular-nums" data-cell="pct">${ev.percentage !== null ? `${escapeHtml(formatNumber(ev.percentage, numFmt))}%` : '—'}</td>
                  <td class="col-center" data-cell="grade"><span class="mk-grade-badge ${gradeBadgeClass(ev)}">${escapeHtml(ev.grade)}</span></td>
                  <td class="col-num tabular-nums" data-cell="gp">${ev.gp !== null ? escapeHtml(Number(ev.gp).toFixed(2)) : '—'}</td>
                  <td class="col-center" data-cell="status">${statusPillHtml(ev, lang)}</td>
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

function renderStudentSheet(container, ws, exam, examSubjects, student, gradingSystem) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const isLocked = exam.status === 'locked';

  const bodyHost = container.querySelector('#mk-grid-host');
  if (!bodyHost) return;

  if (!student) {
    bodyHost.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো শিক্ষার্থী পাওয়া যায়নি', 'No students available'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'শিক্ষার্থীভিত্তিক নম্বর এন্ট্রি করতে প্রথমে অন্তত একজন শিক্ষার্থী যোগ করুন।', 'Add at least one student to enter marks across all subjects.'))}</div>
          <button type="button" class="btn btn-primary" id="mk-empty-add-stu">+ ${escapeHtml(L(lang, 'শিক্ষার্থী যোগ করুন', 'Add Students'))}</button>
        </div>
      </div>
    `;
    bodyHost.querySelector('#mk-empty-add-stu')?.addEventListener('click', () => openQuickStudentModal(container, ws, exam));
    renderStickySaveBar(container, lang, numFmt, 0, isLocked);
    return;
  }

  const items = examSubjects.map((esub) => {
    const draft = draftByKey.get(esub.id) || draftFromRecord(null);
    const ev = evaluateMarkEntry({ ...draft, examSubject: esub, gradingSystem });
    return { examSubject: esub, draft, evaluation: ev };
  });
  const summary = computeStudentSummary(items);
  const invalidCount = items.filter((i) => !i.evaluation.valid).length;

  const kpiHost = container.querySelector('#mk-kpi-host');
  if (kpiHost) kpiHost.innerHTML = '';

  bodyHost.innerHTML = `
    <div class="card mk-grid-card">
      <div class="mk-student-banner">
        <div>
          <div class="mk-banner-kicker">${escapeHtml(L(lang, 'রোল', 'Roll'))} ${escapeHtml(formatNumber(student.roll, numFmt).replace(/,/g, ''))}</div>
          <div class="mk-banner-title">${escapeHtml(displayEntityName(student, lang))}</div>
        </div>
        <div class="mk-banner-badge">${escapeHtml(displayEntityName(gradingSystem, lang))}</div>
      </div>

      <div class="table-wrap mk-table-wrap">
        <table class="data-table mk-table" id="mk-student-table">
          <thead>
            <tr>
              <th>${escapeHtml(L(lang, 'বিষয়', 'Subject'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'পূর্ণমান / পাস', 'Full / Pass'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'লিখিত / প্রাপ্ত', 'Written / Marks'))}</th>
              <th class="col-num">MCQ</th>
              <th class="col-num">${escapeHtml(L(lang, 'ব্যবহারিক', 'Practical'))}</th>
              <th class="no-print col-center">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'মোট', 'Total'))}</th>
              <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
              <th class="col-num">GP</th>
              <th class="col-center">${escapeHtml(L(lang, 'ফলাফল', 'Result'))}</th>
            </tr>
          </thead>
          <tbody>
            ${items.map(({ examSubject: esub, draft, evaluation: ev }) => {
              const useComp = hasComponentMarks(esub);
              const wMax = Number(esub.writtenFull) || 0;
              const mMax = Number(esub.mcqFull) || 0;
              const pMax = Number(esub.practicalFull) || 0;
              const isHifzNo = String(esub.hifz || '').toUpperCase() === 'NO';
              return `
                <tr
                  data-row-key="${escapeHtml(esub.id)}"
                  class="${dirtyKeys.has(esub.id) ? 'is-dirty' : ''} ${!ev.valid ? 'is-invalid-row' : ''} ${ev.status === 'absent' ? 'is-absent-row' : ''} ${ev.status === 'exempt' ? 'is-exempt-row' : ''}"
                >
                  <td class="mk-name-cell">
                    <div class="mk-student-name">
                      ${escapeHtml(esub.subjectName)}
                      ${isHifzNo ? `<span class="mk-pill is-exempt" style="margin-left:6px;">${escapeHtml(L(lang, 'হিফজ বাদ', 'Hifz Excl.'))}</span>` : ''}
                    </div>
                    <div class="mk-row-error" data-cell="err" ${ev.errors.length ? '' : 'hidden'}>${escapeHtml(ev.errors[0] || '')}</div>
                  </td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(esub.fullMarks, numFmt))} / ${escapeHtml(formatNumber(esub.passMarks, numFmt))}</td>
                  ${useComp ? `
                    <td class="col-num">
                      ${wMax > 0
                        ? `<input type="text" inputmode="decimal" class="form-input mk-num-input ${ev.fieldErrors.written ? 'is-invalid' : ''}" data-row-key="${escapeHtml(esub.id)}" data-field="written" value="${escapeHtml(draft.written ?? '')}" placeholder="0–${wMax}" ${isLocked || draft.status !== 'present' ? 'disabled' : ''} />`
                        : '<span class="text-muted">—</span>'
                      }
                    </td>
                    <td class="col-num">
                      ${mMax > 0
                        ? `<input type="text" inputmode="decimal" class="form-input mk-num-input ${ev.fieldErrors.mcq ? 'is-invalid' : ''}" data-row-key="${escapeHtml(esub.id)}" data-field="mcq" value="${escapeHtml(draft.mcq ?? '')}" placeholder="0–${mMax}" ${isLocked || draft.status !== 'present' ? 'disabled' : ''} />`
                        : '<span class="text-muted">—</span>'
                      }
                    </td>
                    <td class="col-num">
                      ${pMax > 0
                        ? `<input type="text" inputmode="decimal" class="form-input mk-num-input ${ev.fieldErrors.practical ? 'is-invalid' : ''}" data-row-key="${escapeHtml(esub.id)}" data-field="practical" value="${escapeHtml(draft.practical ?? '')}" placeholder="0–${pMax}" ${isLocked || draft.status !== 'present' ? 'disabled' : ''} />`
                        : '<span class="text-muted">—</span>'
                      }
                    </td>
                  ` : `
                    <td class="col-num">
                      <input type="text" inputmode="decimal" class="form-input mk-num-input ${ev.fieldErrors.directTotal ? 'is-invalid' : ''}" data-row-key="${escapeHtml(esub.id)}" data-field="directTotal" value="${escapeHtml(draft.directTotal ?? '')}" placeholder="0–${escapeHtml(String(esub.fullMarks))}" ${isLocked || draft.status !== 'present' ? 'disabled' : ''} />
                    </td>
                    <td class="col-num text-muted">—</td>
                    <td class="col-num text-muted">—</td>
                  `}
                  <td class="no-print col-center">
                    <div class="mk-status-seg">
                      <button type="button" class="mk-seg-btn ${draft.status === 'present' ? 'is-active' : ''}" data-status-btn="present" data-row-key="${escapeHtml(esub.id)}" ${isLocked ? 'disabled' : ''}>${escapeHtml(L(lang, 'উপ', 'P'))}</button>
                      <button type="button" class="mk-seg-btn is-abs ${draft.status === 'absent' ? 'is-active' : ''}" data-status-btn="absent" data-row-key="${escapeHtml(esub.id)}" ${isLocked ? 'disabled' : ''}>${escapeHtml(L(lang, 'অনু', 'A'))}</button>
                      <button type="button" class="mk-seg-btn is-ex ${draft.status === 'exempt' ? 'is-active' : ''}" data-status-btn="exempt" data-row-key="${escapeHtml(esub.id)}" ${isLocked ? 'disabled' : ''}>${escapeHtml(L(lang, 'অব্যা', 'E'))}</button>
                    </div>
                  </td>
                  <td class="col-num tabular-nums" data-cell="total"><strong>${ev.total !== null ? escapeHtml(formatNumber(ev.total, numFmt)) : '—'}</strong></td>
                  <td class="col-center" data-cell="grade"><span class="mk-grade-badge ${gradeBadgeClass(ev)}">${escapeHtml(ev.grade)}</span></td>
                  <td class="col-num tabular-nums" data-cell="gp">${ev.gp !== null ? escapeHtml(Number(ev.gp).toFixed(2)) : '—'}</td>
                  <td class="col-center" data-cell="status">${statusPillHtml(ev, lang)}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>

      <div id="mk-student-summary">${renderStudentSummaryFooter(summary, lang, numFmt)}</div>
    </div>
  `;

  const tableEl = bodyHost.querySelector('#mk-student-table');
  attachKeyboardNav(tableEl);

  tableEl?.querySelectorAll('.mk-num-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      const rowKey = inp.getAttribute('data-row-key');
      const field = inp.getAttribute('data-field');
      const esub = examSubjects.find((m) => m.id === rowKey);
      if (!esub) return;
      const curr = draftByKey.get(rowKey) || draftFromRecord(null);
      curr[field] = inp.value;
      draftByKey.set(rowKey, curr);
      markRowDirty(rowKey);
      updateRowDomAndStats(container, rowKey, esub, gradingSystem, examSubjects, true);
    });
  });

  tableEl?.querySelectorAll('[data-status-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isLocked) return;
      const rowKey = btn.getAttribute('data-row-key');
      const nextStatus = btn.getAttribute('data-status-btn');
      const esub = examSubjects.find((m) => m.id === rowKey);
      if (!esub) return;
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
      updateRowDomAndStats(container, rowKey, esub, gradingSystem, examSubjects, true);
    });
  });

  renderStickySaveBar(container, lang, numFmt, invalidCount, isLocked);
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
  const activeStudent = students.find((s) => s.id === selectedStudentId) || null;

  if (!preserveDrafts) {
    if (entryMode === 'subject' && exam && activeSubject) {
      initSubjectDrafts(students, buildExistingMarkMapForSubject(ws, exam, activeSubject));
    } else if (entryMode === 'student' && exam && activeStudent) {
      initStudentDrafts(examSubjects, buildExistingMarkMapForStudent(ws, exam, activeStudent));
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
  }

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const effectiveCls = exam?.classId || filterClassId;
    return !effectiveCls || s.classId === effectiveCls;
  });

  const isLocked = exam?.status === 'locked';

  container.innerHTML = `
    <div id="mk-workspace-root" class="stack-md">
      <div class="mk-print-header print-only">
        <h2>${escapeHtml(instName)}</h2>
        <p>${escapeHtml(exam ? displayEntityName(exam, lang) : '')}${activeSubject && entryMode === 'subject' ? ` · ${escapeHtml(activeSubject.subjectName)}` : ''}</p>
      </div>

      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'নম্বর এন্ট্রি', 'Marks Entry'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'দ্রুত ও নির্ভুলভাবে বিষয়ভিত্তিক বা শিক্ষার্থীভিত্তিক নম্বর সংরক্ষণ করুন। বাংলা ও ইংরেজি উভয় সংখ্যা এবং প্রতিটি পরীক্ষার নিজস্ব গ্রেডিং সিস্টেম সরাসরি কাজ করে।', 'Enter and validate marks rapidly by subject or student with Bengali/English digits and live per-exam grading.'))}</p>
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
            ` : `
              <div class="form-field">
                <label class="form-label" for="mk-student-sel">${escapeHtml(L(lang, 'শিক্ষার্থী নির্বাচন', 'Student'))}</label>
                <select id="mk-student-sel" class="form-select" ${students.length === 0 ? 'disabled' : ''}>
                  ${students.length === 0
                    ? `<option value="">${escapeHtml(L(lang, 'কোনো শিক্ষার্থী নেই', 'No students'))}</option>`
                    : students.map((s) => `
                      <option value="${escapeHtml(s.id)}" ${s.id === selectedStudentId ? 'selected' : ''}>
                        ${escapeHtml(formatNumber(s.roll, numFmt).replace(/,/g, ''))} — ${escapeHtml(displayEntityName(s, lang))}
                      </option>
                    `).join('')
                  }
                </select>
              </div>
            `}

            ${!exam.classId && ws.classes.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="mk-class-sel">${escapeHtml(L(lang, 'শ্রেণি ফিল্টার', 'Class Filter'))}</label>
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

  container.querySelectorAll('[data-mk-mode]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.getAttribute('data-mk-mode');
      if (next === entryMode) return;
      if (!(await confirmDiscardIfDirty(lang))) return;
      entryMode = next;
      statusFilter = 'all';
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

  container.querySelector('#mk-student-sel')?.addEventListener('change', async (e) => {
    if (!(await confirmDiscardIfDirty(lang))) {
      e.target.value = selectedStudentId;
      return;
    }
    selectedStudentId = e.target.value;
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
    if (entryMode === 'subject' && activeSubject) {
      renderSubjectGrid(container, ws, exam, activeSubject, students, gradingSystem);
    } else if (entryMode === 'student') {
      renderStudentSheet(container, ws, exam, examSubjects, activeStudent, gradingSystem);
    }
  }
}
