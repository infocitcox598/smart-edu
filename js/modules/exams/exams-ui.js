/**
 * Smart Edu — Premium Examination Management Module UI
 * Two-level workflow:
 * 1. Executive Exam Overview, Filtering, Lifecycle Status, Clone & Lock
 * 2. Subject & Marks Distribution Mapping (with Written/MCQ/Practical, Hifz YES/NO, Order, Routine Preview)
 */

import { escapeHtml } from '../../core/security.js';
import {
  icon,
  formatNumber,
  formatDate,
  openModal,
  confirmDialog,
  showToast,
} from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState, formatPrefs } from '../../state.js';
import {
  EXAM_TYPES,
  EXAM_STATUSES,
  getExamTypeLabel,
  getExamStatusLabel,
  loadExamsSnapshot,
  saveExam,
  setExamStatus,
  duplicateExam,
  deleteExam,
  saveExamSubject,
  reorderExamSubject,
  deleteExamSubject,
} from './exams-service.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import { openGradingManagerModal } from '../grading/grading-modal.js';

let activeExamId = null; // null => list view, string => subject & marks mapping view
let searchQuery = '';
let filterYearId = '';
let filterClassId = '';
let filterStatus = '';
let cachedSnapshot = null;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function getErrText(err, lang) {
  if (lang === 'bn' && err?.messageBn) return err.messageBn;
  if (lang === 'en' && err?.messageEn) return err.messageEn;
  return err?.message || L(lang, 'কার্যক্রমটি সম্পন্ন করা যায়নি।', 'Operation failed.');
}

function displayEntityName(item, lang) {
  if (!item) return '—';
  if (lang === 'bn') return item.nameBn || item.name || item.nameEn || '—';
  return item.nameEn || item.name || item.nameBn || '—';
}

function statusClass(status) {
  if (status === 'locked') return 'is-locked';
  if (status === 'completed') return 'is-completed';
  if (status === 'ongoing') return 'is-ongoing';
  if (status === 'scheduled') return 'is-scheduled';
  return 'is-draft';
}

function renderListKpis(snapshot, lang, numFmt) {
  const total = snapshot.exams.length;
  const activeCount = snapshot.exams.filter((e) => e.status === 'scheduled' || e.status === 'ongoing').length;
  const doneCount = snapshot.exams.filter((e) => e.status === 'completed' || e.status === 'locked').length;
  const mappedCount = snapshot.examSubjects.length;

  const cards = [
    {
      label: L(lang, 'মোট পরীক্ষা', 'Total Exams'),
      value: formatNumber(total, numFmt),
      iconName: 'clipboardList',
      tone: 'kpi-tone-navy',
      meta: L(lang, 'সকল শিক্ষাবর্ষে', 'All sessions'),
    },
    {
      label: L(lang, 'চলমান / নির্ধারিত', 'Scheduled / Ongoing'),
      value: formatNumber(activeCount, numFmt),
      iconName: 'calendar',
      tone: 'kpi-tone-blue',
      meta: L(lang, 'সক্রিয় সূচি', 'Active schedule'),
    },
    {
      label: L(lang, 'সম্পন্ন / লককৃত', 'Completed / Locked'),
      value: formatNumber(doneCount, numFmt),
      iconName: 'lock',
      tone: 'kpi-tone-green',
      meta: L(lang, 'ফলাফল সুরক্ষিত', 'Publication ready'),
    },
    {
      label: L(lang, 'বিষয় ম্যাপিং', 'Subject Mappings'),
      value: formatNumber(mappedCount, numFmt),
      iconName: 'bookOpen',
      tone: 'kpi-tone-gold',
      meta: L(lang, 'পূর্ণমান ও পাস নম্বরসহ', 'Marks configured'),
    },
  ];

  return `
    <div class="exam-kpi-grid">
      ${cards.map((c) => `
        <div class="exam-kpi-card ${c.tone}">
          <div class="exam-kpi-top">
            <span class="exam-kpi-label">${escapeHtml(c.label)}</span>
            <span class="kpi-icon">${icon(c.iconName, 'icon-sm')}</span>
          </div>
          <div class="exam-kpi-value tabular-nums">${escapeHtml(c.value)}</div>
          <div class="exam-kpi-meta">${escapeHtml(c.meta)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderExamListView(container, snapshot) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  const yearMap = new Map(snapshot.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(snapshot.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const groupMap = new Map(snapshot.groups.map((g) => [g.id, displayEntityName(g, lang)]));
  const gradingMap = new Map((snapshot.gradingSystems || []).map((g) => [g.id, lang === 'bn' ? (g.nameBn || g.name) : (g.name || g.nameBn)]));

  const mappingsByExam = new Map();
  for (const m of snapshot.examSubjects) {
    const list = mappingsByExam.get(m.examId) || [];
    list.push(m);
    mappingsByExam.set(m.examId, list);
  }

  const query = searchQuery.trim().toLowerCase();
  const filtered = snapshot.exams.filter((exam) => {
    if (filterYearId && exam.academicYearId !== filterYearId) return false;
    if (filterClassId && exam.classId !== filterClassId) return false;
    if (filterStatus && exam.status !== filterStatus) return false;
    if (query) {
      const hay = `${exam.nameBn || ''} ${exam.nameEn || ''} ${getExamTypeLabel(exam.examType, lang)}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const missingYear = snapshot.academicYears.length === 0;

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(L(lang, 'পরীক্ষা ব্যবস্থাপনা', 'Examination Management'))}</h1>
        <p class="page-subtitle">${escapeHtml(L(lang, 'শ্রেণি ছাড়াই পরীক্ষা তৈরি করুন এবং প্রতিটি পরীক্ষার জন্য আলাদা গ্রেডিং সিস্টেম (স্ট্যান্ডার্ড GPA 5.00 সহ), বিষয় ও নম্বর বণ্টন নির্ধারণ করুন।', 'Create exams with or without a class, and configure per-exam grading systems (including Standard GPA 5.00), subjects, and marks.'))}</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-outline" id="btn-manage-grading">
          ${icon('award', 'icon-sm')}
          ${escapeHtml(L(lang, 'গ্রেডিং সিস্টেম', 'Grading Systems'))}
        </button>
        <button type="button" class="btn btn-primary" id="btn-create-exam" ${missingYear ? 'disabled' : ''}>
          + ${escapeHtml(L(lang, 'নতুন পরীক্ষা', 'New Exam'))}
        </button>
      </div>
    </div>

    ${renderListKpis(snapshot, lang, numFmt)}

    ${missingYear ? `
      <div class="alert alert-warning" style="margin-bottom: 18px;" role="status">
        <span class="alert-icon">${icon('alertTriangle', 'icon-sm')}</span>
        <div class="alert-body">
          <div class="alert-title">${escapeHtml(L(lang, 'প্রথমে একটি শিক্ষাবর্ষ যোগ করুন', 'Add an academic year first'))}</div>
          <div>${escapeHtml(L(lang, 'নতুন পরীক্ষা তৈরি করতে অন্তত একটি শিক্ষাবর্ষ থাকতে হবে। শ্রেণি ঐচ্ছিক।', 'At least one academic year is required to create an exam. Class is optional.'))}</div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="btn-goto-academic">${escapeHtml(L(lang, 'একাডেমিক সেটআপ', 'Open Academic Setup'))}</button>
      </div>
    ` : ''}

    <section class="card" style="margin-bottom: 18px; padding: 16px 18px;">
      <div class="exam-filter-bar">
        <input
          type="search"
          id="exam-search-input"
          class="form-input exam-search-input"
          value="${escapeHtml(searchQuery)}"
          placeholder="${escapeHtml(L(lang, 'পরীক্ষার নাম দিয়ে খুঁজুন...', 'Search exam name...'))}"
        />
        <select id="exam-filter-year" class="form-select exam-filter-select" aria-label="Filter year">
          <option value="">${escapeHtml(L(lang, 'সকল শিক্ষাবর্ষ', 'All years'))}</option>
          ${snapshot.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${filterYearId === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
        </select>
        <select id="exam-filter-class" class="form-select exam-filter-select" aria-label="Filter class">
          <option value="">${escapeHtml(L(lang, 'সকল শ্রেণি', 'All classes'))}</option>
          ${snapshot.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
        </select>
        <select id="exam-filter-status" class="form-select exam-filter-select" aria-label="Filter status">
          <option value="">${escapeHtml(L(lang, 'সকল অবস্থা', 'All statuses'))}</option>
          ${EXAM_STATUSES.map((s) => `<option value="${s.id}" ${filterStatus === s.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? s.bn : s.en)}</option>`).join('')}
        </select>
      </div>
    </section>

    ${filtered.length === 0 ? `
      <section class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('clipboardList')}</div>
          <div class="empty-state-title">${escapeHtml(snapshot.exams.length === 0
            ? L(lang, 'এখনো কোনো পরীক্ষা তৈরি করা হয়নি', 'No examinations created yet')
            : L(lang, 'ফিল্টারের সাথে কোনো পরীক্ষা মেলেনি', 'No matching examinations'))}</div>
          <div class="empty-state-desc">${escapeHtml(snapshot.exams.length === 0
            ? L(lang, '“নতুন পরীক্ষা” বাটনে ক্লিক করে অর্ধবার্ষিক, বার্ষিক বা মডেল পরীক্ষা তৈরি শুরু করুন।', 'Click "New Exam" to set up your first term, annual, or model examination.')
            : L(lang, 'সার্চ বা ফিল্টার পরিবর্তন করে আবার চেষ্টা করুন।', 'Try adjusting your search or filter selections.'))}</div>
        </div>
      </section>
    ` : `
      <div class="exam-card-grid">
        ${filtered.map((exam) => {
          const maps = mappingsByExam.get(exam.id) || [];
          const totalFull = maps.reduce((s, m) => s + (Number(m.fullMarks) || 0), 0);
          const isLocked = exam.status === 'locked';
          const altTitle = lang === 'bn' ? exam.nameEn : exam.nameBn;
          const dateRange = exam.startDate
            ? `${formatDate(exam.startDate, prefs)}${exam.endDate ? ` – ${formatDate(exam.endDate, prefs)}` : ''}`
            : L(lang, 'তারিখ নির্ধারিত নয়', 'Dates not set');

          return `
            <article class="exam-card ${isLocked ? 'is-locked-card' : ''}">
              <div class="exam-card-head">
                <div class="exam-card-title-wrap">
                  <div class="exam-type-kicker">${escapeHtml(getExamTypeLabel(exam.examType, lang))}</div>
                  <h3 class="exam-card-title">${escapeHtml(displayEntityName(exam, lang))}</h3>
                  ${altTitle && altTitle !== displayEntityName(exam, lang) ? `<div class="exam-card-alt">${escapeHtml(altTitle)}</div>` : ''}
                </div>
                <span class="exam-status-tag ${statusClass(exam.status)}">
                  ${isLocked ? icon('lock', 'icon-sm') : ''}
                  ${escapeHtml(getExamStatusLabel(exam.status, lang))}
                </span>
              </div>

              <div class="exam-meta-grid">
                <div class="exam-meta-item">
                  <span class="exam-meta-label">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Year'))}</span>
                  <span class="exam-meta-val">${escapeHtml(yearMap.get(exam.academicYearId) || '—')}</span>
                </div>
                <div class="exam-meta-item">
                  <span class="exam-meta-label">${escapeHtml(L(lang, 'শ্রেণি', 'Class'))}</span>
                  <span class="exam-meta-val">${escapeHtml(exam.classId ? (classMap.get(exam.classId) || '—') : L(lang, 'সকল শ্রেণি', 'All classes'))}${exam.groupId ? ` · ${escapeHtml(groupMap.get(exam.groupId) || '')}` : ''}</span>
                </div>
                <div class="exam-meta-item">
                  <span class="exam-meta-label">${escapeHtml(L(lang, 'বিষয় / পূর্ণমান', 'Subjects / Marks'))}</span>
                  <span class="exam-meta-val tabular-nums">${escapeHtml(formatNumber(maps.length, numFmt))} / ${escapeHtml(formatNumber(totalFull, numFmt))}</span>
                </div>
                <div class="exam-meta-item">
                  <span class="exam-meta-label">${escapeHtml(L(lang, 'গ্রেডিং সিস্টেম', 'Grading'))}</span>
                  <span class="exam-meta-val">${escapeHtml(gradingMap.get(exam.gradingSystemId || STANDARD_GRADING_ID) || L(lang, 'স্ট্যান্ডার্ড (GPA 5.00)', 'Standard (GPA 5.00)'))}</span>
                </div>
              </div>

              <div class="exam-date-line">
                ${icon('calendar', 'icon-sm')}
                <span>${escapeHtml(dateRange)}</span>
              </div>

              <div class="exam-card-footer">
                <button type="button" class="btn btn-primary btn-sm" data-open-exam="${escapeHtml(exam.id)}">
                  ${icon('bookOpen', 'icon-sm')}
                  ${escapeHtml(L(lang, 'বিষয় ও নম্বর', 'Subjects & Marks'))}
                </button>
                <div class="exam-card-icon-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-edit-exam="${escapeHtml(exam.id)}" ${isLocked ? 'disabled' : ''}>
                    ${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" data-copy-exam="${escapeHtml(exam.id)}">
                    ${escapeHtml(L(lang, 'কপি', 'Clone'))}
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" data-toggle-lock="${escapeHtml(exam.id)}">
                    ${isLocked ? L(lang, 'আনলক', 'Unlock') : L(lang, 'লক', 'Lock')}
                  </button>
                  <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-exam="${escapeHtml(exam.id)}" ${isLocked ? 'disabled' : ''}>
                    ${escapeHtml(L(lang, 'মুছুন', 'Delete'))}
                  </button>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `}
  `;

  bindListEvents(container, snapshot);
}

function renderExamDetailView(container, snapshot, exam) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  const yearName = snapshot.academicYears.find((y) => y.id === exam.academicYearId)?.name || '—';
  const className = exam.classId
    ? displayEntityName(snapshot.classes.find((c) => c.id === exam.classId), lang)
    : L(lang, 'সকল শ্রেণি', 'All classes');
  const groupName = exam.groupId ? displayEntityName(snapshot.groups.find((g) => g.id === exam.groupId), lang) : '';
  const gradingObj = (snapshot.gradingSystems || []).find((g) => g.id === (exam.gradingSystemId || STANDARD_GRADING_ID));
  const gradingName = gradingObj
    ? (lang === 'bn' ? (gradingObj.nameBn || gradingObj.name) : (gradingObj.name || gradingObj.nameBn))
    : L(lang, 'স্ট্যান্ডার্ড গ্রেডিং সিস্টেম (GPA 5.00)', 'Standard Grading System (GPA 5.00)');
  const isLocked = exam.status === 'locked';

  const mappings = snapshot.examSubjects.filter((m) => m.examId === exam.id);
  const sumFull = mappings.reduce((s, m) => s + (Number(m.fullMarks) || 0), 0);
  const sumPass = mappings.reduce((s, m) => s + (Number(m.passMarks) || 0), 0);
  const sumWritten = mappings.reduce((s, m) => s + (Number(m.writtenFull) || 0), 0);
  const sumMcq = mappings.reduce((s, m) => s + (Number(m.mcqFull) || 0), 0);
  const sumPractical = mappings.reduce((s, m) => s + (Number(m.practicalFull) || 0), 0);

  container.innerHTML = `
    <div class="page-header no-print">
      <div class="page-header-text">
        <button type="button" class="btn btn-ghost btn-sm merit-back-link" id="btn-back-to-exams">
          ${icon('arrowLeft', 'icon-sm')}
          ${escapeHtml(L(lang, 'সকল পরীক্ষায় ফিরে যান', 'Back to All Exams'))}
        </button>
        <h1 class="page-title">${escapeHtml(displayEntityName(exam, lang))}</h1>
        <p class="page-subtitle">
          ${escapeHtml(getExamTypeLabel(exam.examType, lang))} · ${escapeHtml(yearName)} · ${escapeHtml(className)}${groupName ? ` · ${escapeHtml(groupName)}` : ''} · ${escapeHtml(gradingName)}
        </p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-outline" id="btn-print-exam-summary">
          ${icon('fileText', 'icon-sm')}
          ${escapeHtml(L(lang, 'প্রিন্ট প্রিভিউ', 'Print Routine'))}
        </button>
        <button type="button" class="btn btn-outline" id="btn-detail-lock">
          ${icon('lock', 'icon-sm')}
          ${escapeHtml(isLocked ? L(lang, 'আনলক করুন', 'Unlock Exam') : L(lang, 'পরীক্ষা লক করুন', 'Lock Exam'))}
        </button>
        <button type="button" class="btn btn-primary" id="btn-add-exam-subject" ${isLocked ? 'disabled' : ''}>
          + ${escapeHtml(L(lang, 'বিষয় যোগ করুন', 'Add Subject'))}
        </button>
      </div>
    </div>

    ${isLocked ? `
      <div class="alert alert-warning no-print" role="status" style="margin-bottom: 18px;">
        <span class="alert-icon">${icon('lock', 'icon-sm')}</span>
        <div class="alert-body">
          <div class="alert-title">${escapeHtml(L(lang, 'এই পরীক্ষাটি লক করা আছে', 'This examination is locked'))}</div>
          <div>${escapeHtml(L(lang, 'ফলাফল সুরক্ষার জন্য বিষয় বা নম্বর পরিবর্তন বন্ধ রাখা হয়েছে। পরিবর্তন করতে হলে প্রথমে আনলক করুন।', 'Subject mapping is read-only to protect published results. Unlock first to edit.'))}</div>
        </div>
      </div>
    ` : ''}

    <div class="exam-kpi-grid">
      <div class="exam-kpi-card kpi-tone-navy">
        <div class="exam-kpi-top"><span class="exam-kpi-label">${escapeHtml(L(lang, 'মোট বিষয়', 'Mapped Subjects'))}</span><span class="kpi-icon">${icon('bookOpen', 'icon-sm')}</span></div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(mappings.length, numFmt))}</div>
        <div class="exam-kpi-meta">${escapeHtml(getExamStatusLabel(exam.status, lang))}</div>
      </div>
      <div class="exam-kpi-card kpi-tone-blue">
        <div class="exam-kpi-top"><span class="exam-kpi-label">${escapeHtml(L(lang, 'মোট পূর্ণমান', 'Total Full Marks'))}</span><span class="kpi-icon">${icon('barChart', 'icon-sm')}</span></div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(sumFull, numFmt))}</div>
        <div class="exam-kpi-meta">${escapeHtml(L(lang, 'সকল বিষয়ের সমষ্টি', 'Sum of full marks'))}</div>
      </div>
      <div class="exam-kpi-card kpi-tone-green">
        <div class="exam-kpi-top"><span class="exam-kpi-label">${escapeHtml(L(lang, 'মোট পাস নম্বর', 'Total Pass Marks'))}</span><span class="kpi-icon">${icon('checkCircle', 'icon-sm')}</span></div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(sumPass, numFmt))}</div>
        <div class="exam-kpi-meta">${escapeHtml(L(lang, `গড় পাস হার: ${formatNumber(exam.passPercent ?? 33, numFmt)}%`, `Default pass: ${exam.passPercent ?? 33}%`))}</div>
      </div>
      <div class="exam-kpi-card kpi-tone-gold">
        <div class="exam-kpi-top"><span class="exam-kpi-label">${escapeHtml(L(lang, 'সমন্বিত ওজন', 'Result Weight'))}</span><span class="kpi-icon">${icon('award', 'icon-sm')}</span></div>
        <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(exam.weightPercent ?? 100, numFmt))}%</div>
        <div class="exam-kpi-meta">${escapeHtml(exam.startDate ? formatDate(exam.startDate, prefs) : L(lang, 'তারিখ নির্ধারিত নয়', 'No date set'))}</div>
      </div>
    </div>

    <section class="card">
      <div class="card-header acad-card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'বিষয় ও নম্বর বণ্টন তালিকা', 'Subject & Marks Distribution'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'লিখিত, MCQ, ব্যবহারিক বিভাজন, পাস নম্বর এবং হিফজ গণনার নিয়ম সেট করুন। হিফজ “NO” বিষয় মেধাক্রম থেকে বাদ যাবে।', 'Configure written, MCQ, practical splits, pass marks, and Hifz YES/NO inclusion for merit ranking.'))}</p>
        </div>
        <span class="exam-status-tag ${statusClass(exam.status)}">${escapeHtml(getExamStatusLabel(exam.status, lang))}</span>
      </div>

      ${mappings.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('bookOpen')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই পরীক্ষায় এখনো কোনো বিষয় যোগ করা হয়নি', 'No subjects mapped yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, '“বিষয় যোগ করুন” বাটনে ক্লিক করে প্রতিটি বিষয়ের পূর্ণমান ও পাস নম্বর নির্ধারণ করুন।', 'Click "Add Subject" to define full marks, pass marks, and optional splits.'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'ক্রম', 'Order'))}</th>
                <th>${escapeHtml(L(lang, 'বিষয়', 'Subject'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'পূর্ণমান', 'Full'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'লিখিত', 'Written'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'MCQ', 'MCQ'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'ব্যবহারিক', 'Practical'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'পাস', 'Pass'))}</th>
                <th>${escapeHtml(L(lang, 'তারিখ', 'Date'))}</th>
                <th>${escapeHtml(L(lang, 'হিফজ', 'Hifz'))}</th>
                <th class="col-num no-print">${escapeHtml(L(lang, 'করণীয়', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${mappings.map((m, idx) => `
                <tr>
                  <td class="col-nowrap">
                    <div class="acad-order-btns">
                      <span class="acad-order-num tabular-nums">${escapeHtml(formatNumber(idx + 1, numFmt))}</span>
                      <button type="button" class="btn btn-outline btn-icon btn-sm acad-mini-btn no-print" data-move-sub="${escapeHtml(m.id)}" data-dir="up" ${idx === 0 || isLocked ? 'disabled' : ''} aria-label="Move up">↑</button>
                      <button type="button" class="btn btn-outline btn-icon btn-sm acad-mini-btn no-print" data-move-sub="${escapeHtml(m.id)}" data-dir="down" ${idx === mappings.length - 1 || isLocked ? 'disabled' : ''} aria-label="Move down">↓</button>
                    </div>
                  </td>
                  <td>
                    <strong>${escapeHtml(m.subjectName)}</strong>
                    ${m.subjectCode ? `<div class="acad-subtext font-mono">${escapeHtml(m.subjectCode)}</div>` : ''}
                  </td>
                  <td class="col-num"><strong>${escapeHtml(formatNumber(m.fullMarks, numFmt))}</strong></td>
                  <td class="col-num">${m.writtenFull !== null && m.writtenFull !== undefined ? escapeHtml(formatNumber(m.writtenFull, numFmt)) : '—'}</td>
                  <td class="col-num">${m.mcqFull !== null && m.mcqFull !== undefined ? escapeHtml(formatNumber(m.mcqFull, numFmt)) : '—'}</td>
                  <td class="col-num">${m.practicalFull !== null && m.practicalFull !== undefined ? escapeHtml(formatNumber(m.practicalFull, numFmt)) : '—'}</td>
                  <td class="col-num"><strong>${escapeHtml(formatNumber(m.passMarks, numFmt))}</strong></td>
                  <td class="col-nowrap">${m.examDate ? escapeHtml(formatDate(m.examDate, prefs)) : '—'}</td>
                  <td class="col-nowrap">
                    ${m.hifz === 'NO'
                      ? `<span class="acad-status-tag is-archived">NO (${escapeHtml(L(lang, 'বাদ', 'Excluded'))})</span>`
                      : m.hifz === 'YES'
                        ? `<span class="acad-status-tag is-active">YES</span>`
                        : '—'}
                  </td>
                  <td class="col-num col-nowrap no-print">
                    <div class="acad-row-actions">
                      <button type="button" class="btn btn-outline btn-sm" data-edit-sub="${escapeHtml(m.id)}" ${isLocked ? 'disabled' : ''}>${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}</button>
                      <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-sub="${escapeHtml(m.id)}" ${isLocked ? 'disabled' : ''}>${escapeHtml(L(lang, 'মুছুন', 'Delete'))}</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
            <tfoot>
              <tr class="exam-table-total-row">
                <td colspan="2"><strong>${escapeHtml(L(lang, 'সর্বমোট', 'Total'))}</strong></td>
                <td class="col-num"><strong>${escapeHtml(formatNumber(sumFull, numFmt))}</strong></td>
                <td class="col-num"><strong>${escapeHtml(formatNumber(sumWritten, numFmt))}</strong></td>
                <td class="col-num"><strong>${escapeHtml(formatNumber(sumMcq, numFmt))}</strong></td>
                <td class="col-num"><strong>${escapeHtml(formatNumber(sumPractical, numFmt))}</strong></td>
                <td class="col-num"><strong>${escapeHtml(formatNumber(sumPass, numFmt))}</strong></td>
                <td colspan="3"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      `}
    </section>

    ${exam.notes ? `
      <section class="card" style="margin-top: 18px;">
        <h3 class="card-title" style="margin-bottom: 6px;">${escapeHtml(L(lang, 'পরীক্ষার নির্দেশনা / নোট', 'Instructions / Notes'))}</h3>
        <p style="font-size: 0.875rem; color: var(--text-secondary); line-height: 1.6; white-space: pre-wrap;">${escapeHtml(exam.notes)}</p>
      </section>
    ` : ''}
  `;

  bindDetailEvents(container, snapshot, exam);
}

function openExamModal(container, snapshot, existing = null) {
  const lang = getState().prefs.language;
  const gradingSystems = snapshot.gradingSystems || [];
  const defaultGradingObj = gradingSystems.find((g) => g.isDefault) || gradingSystems[0];
  const defaultGradingId = existing?.gradingSystemId || defaultGradingObj?.id || STANDARD_GRADING_ID;
  const defaultYear = existing?.academicYearId || filterYearId || getState().currentYear?.id || snapshot.academicYears[0]?.id || '';
  const defaultClass = existing ? (existing.classId || '') : (filterClassId || '');

  const buildScaleSnippet = (gId) => {
    const g = gradingSystems.find((item) => item.id === gId);
    if (!g || !Array.isArray(g.scale)) return '';
    return g.scale.map((r) => `${r.grade}: ${r.min}–${r.max}% (${Number(r.gp).toFixed(2)})`).join(' · ');
  };

  openModal({
    title: existing ? L(lang, 'পরীক্ষা সম্পাদনা', 'Edit Examination') : L(lang, 'নতুন পরীক্ষা তৈরি করুন', 'Create New Examination'),
    maxWidth: '660px',
    bodyHtml: `
      <form id="exam-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="exm-name-bn">${escapeHtml(L(lang, 'পরীক্ষার নাম (বাংলা)', 'Exam Name (Bengali)'))}</label>
            <input id="exm-name-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || '')}" placeholder="যেমন: অর্ধবার্ষিক পরীক্ষা ২০২৬" />
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-name-en">${escapeHtml(L(lang, 'পরীক্ষার নাম (ইংরেজি)', 'Exam Name (English)'))}</label>
            <input id="exm-name-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. Half-Yearly Exam 2026" />
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-type">${escapeHtml(L(lang, 'পরীক্ষার ধরন', 'Exam Type'))}</label>
            <select id="exm-type" class="form-select">
              ${EXAM_TYPES.map((t) => `<option value="${t.id}" ${(existing?.examType || 'half_yearly') === t.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? t.bn : t.en)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-status">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</label>
            <select id="exm-status" class="form-select">
              ${EXAM_STATUSES.filter((s) => s.id !== 'locked').map((s) => `<option value="${s.id}" ${(existing?.status || 'draft') === s.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? s.bn : s.en)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-year">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))} <span class="form-required">*</span></label>
            <select id="exm-year" class="form-select" required>
              ${snapshot.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${defaultYear === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-class">${escapeHtml(L(lang, 'শ্রেণি (ঐচ্ছিক)', 'Class (optional)'))}</label>
            <select id="exm-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— শ্রেণি ছাড়াই / সকল শ্রেণি —', '— No specific class / All —'))}</option>
              ${snapshot.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${defaultClass === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="exm-grading">${escapeHtml(L(lang, 'গ্রেডিং সিস্টেম', 'Grading System'))} <span class="form-required">*</span></label>
            <select id="exm-grading" class="form-select" required>
              ${gradingSystems.map((g) => `
                <option value="${escapeHtml(g.id)}" ${defaultGradingId === g.id ? 'selected' : ''}>
                  ${escapeHtml(lang === 'bn' ? (g.nameBn || g.name) : (g.name || g.nameBn))}
                </option>
              `).join('')}
            </select>
            <div class="form-hint" id="exm-grading-preview">${escapeHtml(buildScaleSnippet(defaultGradingId))}</div>
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="exm-group">${escapeHtml(L(lang, 'বিভাগ / গ্রুপ (ঐচ্ছিক)', 'Group / Stream (optional)'))}</label>
            <select id="exm-group" class="form-select">
              <option value="">${escapeHtml(L(lang, 'সকল বিভাগ (সাধারণ)', 'All groups (General)'))}</option>
              ${snapshot.groups.map((g) => `<option value="${escapeHtml(g.id)}" ${(existing?.groupId || '') === g.id ? 'selected' : ''}>${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-start">${escapeHtml(L(lang, 'শুরুর তারিখ', 'Start Date'))}</label>
            <input id="exm-start" class="form-input" type="date" value="${escapeHtml(existing?.startDate || '')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-end">${escapeHtml(L(lang, 'শেষের তারিখ', 'End Date'))}</label>
            <input id="exm-end" class="form-input" type="date" value="${escapeHtml(existing?.endDate || '')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-weight">${escapeHtml(L(lang, 'ফলাফলের ওজন (%)', 'Result Weight (%)'))}</label>
            <input id="exm-weight" class="form-input" type="number" min="0" max="100" step="0.5" value="${escapeHtml(String(existing?.weightPercent ?? 100))}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="exm-pass">${escapeHtml(L(lang, 'ডিফল্ট পাস হার (%)', 'Default Pass (%)'))}</label>
            <input id="exm-pass" class="form-input" type="number" min="0" max="100" step="1" value="${escapeHtml(String(existing?.passPercent ?? 33))}" />
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="exm-notes">${escapeHtml(L(lang, 'নির্দেশনা / মন্তব্য (ঐচ্ছিক)', 'Instructions / Notes (optional)'))}</label>
            <textarea id="exm-notes" class="form-textarea" placeholder="${escapeHtml(L(lang, 'যেমন: সকাল ১০টায় পরীক্ষা শুরু হবে।', 'e.g. Exam starts at 10:00 AM.'))}">${escapeHtml(existing?.notes || '')}</textarea>
          </div>
        </div>
        <div id="exam-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="exam-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Exam'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#exam-modal-error');
      const gradingSelect = root.querySelector('#exm-grading');
      const gradingPreview = root.querySelector('#exm-grading-preview');
      gradingSelect?.addEventListener('change', () => {
        if (gradingPreview) gradingPreview.textContent = buildScaleSnippet(gradingSelect.value);
      });

      root.querySelector('#exam-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await saveExam({
            id: existing?.id || null,
            nameBn: root.querySelector('#exm-name-bn')?.value,
            nameEn: root.querySelector('#exm-name-en')?.value,
            examType: root.querySelector('#exm-type')?.value,
            status: root.querySelector('#exm-status')?.value,
            academicYearId: root.querySelector('#exm-year')?.value,
            classId: root.querySelector('#exm-class')?.value,
            groupId: root.querySelector('#exm-group')?.value,
            gradingSystemId: gradingSelect?.value || STANDARD_GRADING_ID,
            startDate: root.querySelector('#exm-start')?.value,
            endDate: root.querySelector('#exm-end')?.value,
            weightPercent: root.querySelector('#exm-weight')?.value,
            passPercent: root.querySelector('#exm-pass')?.value,
            notes: root.querySelector('#exm-notes')?.value,
          });
          close();
          showToast(L(lang, 'পরীক্ষার তথ্য সফলভাবে সংরক্ষণ হয়েছে।', 'Examination saved.'), 'success');
          await renderExamsSetupModule(container);
        } catch (err) {
          if (errEl) {
            errEl.textContent = getErrText(err, lang);
            errEl.hidden = false;
          }
        }
      });
    },
  });
}

function openSubjectMappingModal(container, snapshot, exam, existing = null) {
  const lang = getState().prefs.language;
  const classSubjects = snapshot.subjects.filter((s) => !exam.classId || !s.classId || s.classId === exam.classId);
  const defaultPassMarks = existing?.passMarks ?? Math.round((100 * (exam.passPercent ?? 33)) / 100);

  openModal({
    title: existing ? L(lang, 'বিষয় ও নম্বর সম্পাদনা', 'Edit Subject & Marks') : L(lang, 'পরীক্ষায় বিষয় যোগ করুন', 'Add Subject to Exam'),
    maxWidth: '620px',
    bodyHtml: `
      <form id="esub-form" class="stack-md">
        <div class="form-grid">
          ${classSubjects.length > 0 ? `
            <div class="form-field is-full">
              <label class="form-label" for="esub-pick">${escapeHtml(L(lang, 'বিদ্যমান তালিকা থেকে বাছাই (ঐচ্ছিক)', 'Select existing subject (optional)'))}</label>
              <select id="esub-pick" class="form-select">
                <option value="">${escapeHtml(L(lang, '— নিজে নাম লিখুন —', '— Enter manually —'))}</option>
                ${classSubjects.map((s) => `
                  <option
                    value="${escapeHtml(s.id)}"
                    data-name="${escapeHtml(displayEntityName(s, lang))}"
                    data-code="${escapeHtml(s.code || '')}"
                    data-full="${escapeHtml(s.fullMarks ?? '')}"
                    data-pass="${escapeHtml(s.passMarks ?? '')}"
                    data-written="${escapeHtml(s.writtenFull ?? '')}"
                    data-mcq="${escapeHtml(s.mcqFull ?? '')}"
                    data-practical="${escapeHtml(s.practicalFull ?? '')}"
                    data-hifz="${escapeHtml(s.hifz || '')}"
                    ${existing?.subjectId === s.id ? 'selected' : ''}
                  >
                    ${escapeHtml(displayEntityName(s, lang))}${s.code ? ` (${escapeHtml(s.code)})` : ''}
                  </option>
                `).join('')}
              </select>
            </div>
          ` : ''}

          <div class="form-field">
            <label class="form-label" for="esub-name">${escapeHtml(L(lang, 'বিষয়ের নাম', 'Subject Name'))} <span class="form-required">*</span></label>
            <input id="esub-name" class="form-input" type="text" value="${escapeHtml(existing?.subjectName || '')}" placeholder="যেমন: বাংলা ১ম পত্র" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="esub-code">${escapeHtml(L(lang, 'বিষয় কোড (ঐচ্ছিক)', 'Subject Code (optional)'))}</label>
            <input id="esub-code" class="form-input" type="text" value="${escapeHtml(existing?.subjectCode || '')}" placeholder="e.g. 101" />
          </div>

          <div class="form-field is-full">
            <span class="form-label">${escapeHtml(L(lang, 'দ্রুত পূর্ণমান নির্বাচন:', 'Quick full marks:'))}</span>
            <div class="row-wrap">
              ${[50, 100, 150, 200].map((v) => `
                <button type="button" class="btn btn-outline btn-sm" data-quick-full="${v}">${v}</button>
              `).join('')}
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="esub-full">${escapeHtml(L(lang, 'পূর্ণমান', 'Full Marks'))} <span class="form-required">*</span></label>
            <input id="esub-full" class="form-input" type="number" min="1" step="0.5" value="${escapeHtml(String(existing?.fullMarks ?? 100))}" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="esub-pass">${escapeHtml(L(lang, 'পাস নম্বর', 'Pass Marks'))} <span class="form-required">*</span></label>
            <input id="esub-pass" class="form-input" type="number" min="0" step="0.5" value="${escapeHtml(String(defaultPassMarks))}" required />
          </div>

          <div class="form-field">
            <label class="form-label" for="esub-written">${escapeHtml(L(lang, 'লিখিত (ঐচ্ছিক)', 'Written (optional)'))}</label>
            <input id="esub-written" class="form-input" type="number" min="0" step="0.5" value="${escapeHtml(existing?.writtenFull !== null && existing?.writtenFull !== undefined ? String(existing.writtenFull) : '')}" placeholder="e.g. 70" />
          </div>
          <div class="form-field">
            <label class="form-label" for="esub-mcq">${escapeHtml(L(lang, 'MCQ / নৈর্ব্যক্তিক (ঐচ্ছিক)', 'MCQ (optional)'))}</label>
            <input id="esub-mcq" class="form-input" type="number" min="0" step="0.5" value="${escapeHtml(existing?.mcqFull !== null && existing?.mcqFull !== undefined ? String(existing.mcqFull) : '')}" placeholder="e.g. 30" />
          </div>
          <div class="form-field">
            <label class="form-label" for="esub-practical">${escapeHtml(L(lang, 'ব্যবহারিক (ঐচ্ছিক)', 'Practical (optional)'))}</label>
            <input id="esub-practical" class="form-input" type="number" min="0" step="0.5" value="${escapeHtml(existing?.practicalFull !== null && existing?.practicalFull !== undefined ? String(existing.practicalFull) : '')}" placeholder="e.g. 25" />
          </div>
          <div class="form-field">
            <label class="form-label" for="esub-date">${escapeHtml(L(lang, 'পরীক্ষার তারিখ (ঐচ্ছিক)', 'Exam Date (optional)'))}</label>
            <input id="esub-date" class="form-input" type="date" value="${escapeHtml(existing?.examDate || '')}" />
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="esub-hifz">${escapeHtml(L(lang, 'হিফজ গণনার নিয়ম (ঐচ্ছিক)', 'Hifz Merit Ranking Rule (optional)'))}</label>
            <select id="esub-hifz" class="form-select">
              <option value="" ${!existing?.hifz ? 'selected' : ''}>${escapeHtml(L(lang, 'সাধারণ বিষয় (গণনায় থাকবে)', 'Normal subject (counted)'))}</option>
              <option value="YES" ${existing?.hifz === 'YES' ? 'selected' : ''}>YES — ${escapeHtml(L(lang, 'হিফজ বিষয় হিসেবে গণনায় থাকবে', 'Hifz subject (counted)'))}</option>
              <option value="NO" ${existing?.hifz === 'NO' ? 'selected' : ''}>NO — ${escapeHtml(L(lang, 'মোট নম্বর, গড়, GPA ও মেধাক্রম থেকে বাদ যাবে', 'Excluded from totals, GPA & merit rank'))}</option>
            </select>
          </div>
        </div>
        <div id="esub-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="esub-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Subject'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#esub-modal-error');
      const fullInput = root.querySelector('#esub-full');
      const passInput = root.querySelector('#esub-pass');
      const nameInput = root.querySelector('#esub-name');
      const codeInput = root.querySelector('#esub-code');
      const pickSelect = root.querySelector('#esub-pick');

      pickSelect?.addEventListener('change', () => {
        const opt = pickSelect.selectedOptions?.[0];
        if (!opt || !opt.value) return;
        if (nameInput) nameInput.value = opt.getAttribute('data-name') || '';
        if (codeInput) codeInput.value = opt.getAttribute('data-code') || '';
        const dFull = opt.getAttribute('data-full');
        const dPass = opt.getAttribute('data-pass');
        const dWritten = opt.getAttribute('data-written');
        const dMcq = opt.getAttribute('data-mcq');
        const dPractical = opt.getAttribute('data-practical');
        const dHifz = opt.getAttribute('data-hifz');
        if (fullInput && dFull) fullInput.value = dFull;
        if (passInput && dPass) passInput.value = dPass;
        const wEl = root.querySelector('#esub-written');
        const mEl = root.querySelector('#esub-mcq');
        const pEl = root.querySelector('#esub-practical');
        const hEl = root.querySelector('#esub-hifz');
        if (wEl) wEl.value = dWritten || '';
        if (mEl) mEl.value = dMcq || '';
        if (pEl) pEl.value = dPractical || '';
        if (hEl) hEl.value = dHifz || '';
      });

      root.querySelectorAll('[data-quick-full]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = Number(btn.getAttribute('data-quick-full'));
          if (fullInput) fullInput.value = String(val);
          if (passInput) passInput.value = String(Math.round((val * (exam.passPercent ?? 33)) / 100));
        });
      });

      root.querySelector('#esub-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await saveExamSubject({
            id: existing?.id || null,
            examId: exam.id,
            subjectId: pickSelect?.value || existing?.subjectId || '',
            subjectName: nameInput?.value,
            subjectCode: codeInput?.value,
            fullMarks: fullInput?.value,
            passMarks: passInput?.value,
            writtenFull: root.querySelector('#esub-written')?.value,
            mcqFull: root.querySelector('#esub-mcq')?.value,
            practicalFull: root.querySelector('#esub-practical')?.value,
            examDate: root.querySelector('#esub-date')?.value,
            hifz: root.querySelector('#esub-hifz')?.value,
            order: existing?.order || null,
          });
          close();
          showToast(L(lang, 'বিষয় ও নম্বর সফলভাবে সংরক্ষণ হয়েছে।', 'Subject mapping saved.'), 'success');
          await renderExamsSetupModule(container);
        } catch (err) {
          if (errEl) {
            errEl.textContent = getErrText(err, lang);
            errEl.hidden = false;
          }
        }
      });
    },
  });
}

function bindListEvents(container, snapshot) {
  const lang = getState().prefs.language;

  container.querySelector('#btn-goto-academic')?.addEventListener('click', () => navigate('academic'));
  container.querySelector('#btn-manage-grading')?.addEventListener('click', () => {
    openGradingManagerModal({
      onChanged: async () => {
        await renderExamsSetupModule(container);
      },
    });
  });
  container.querySelector('#btn-create-exam')?.addEventListener('click', () => openExamModal(container, snapshot, null));

  container.querySelector('#exam-search-input')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderExamListView(container, snapshot);
    const next = container.querySelector('#exam-search-input');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });
  container.querySelector('#exam-filter-year')?.addEventListener('change', (e) => {
    filterYearId = e.target.value;
    renderExamListView(container, snapshot);
  });
  container.querySelector('#exam-filter-class')?.addEventListener('change', (e) => {
    filterClassId = e.target.value;
    renderExamListView(container, snapshot);
  });
  container.querySelector('#exam-filter-status')?.addEventListener('change', (e) => {
    filterStatus = e.target.value;
    renderExamListView(container, snapshot);
  });

  container.querySelectorAll('[data-open-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeExamId = btn.getAttribute('data-open-exam');
      const exam = snapshot.exams.find((e) => e.id === activeExamId);
      if (exam) renderExamDetailView(container, snapshot, exam);
    });
  });

  container.querySelectorAll('[data-edit-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const exam = snapshot.exams.find((e) => e.id === btn.getAttribute('data-edit-exam'));
      if (exam) openExamModal(container, snapshot, exam);
    });
  });

  container.querySelectorAll('[data-copy-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await duplicateExam(btn.getAttribute('data-copy-exam'));
        showToast(L(lang, 'পরীক্ষাটি বিষয়সহ কপি করা হয়েছে।', 'Exam cloned with subjects.'), 'success');
        await renderExamsSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  container.querySelectorAll('[data-toggle-lock]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const exam = snapshot.exams.find((e) => e.id === btn.getAttribute('data-toggle-lock'));
      if (!exam) return;
      const locking = exam.status !== 'locked';
      const ok = await confirmDialog({
        title: locking ? L(lang, 'পরীক্ষা লক করুন', 'Lock Examination') : L(lang, 'পরীক্ষা আনলক করুন', 'Unlock Examination'),
        message: locking
          ? L(lang, 'লক করলে এই পরীক্ষার তথ্য ও বিষয় পরিবর্তন সাময়িকভাবে বন্ধ থাকবে।', 'Locking prevents edits to exam details and subject marks until unlocked.')
          : L(lang, 'আনলক করলে আবার বিষয় ও নম্বর পরিবর্তন করা যাবে।', 'Unlocking will allow editing exam details and subject mappings again.'),
        confirmLabel: locking ? L(lang, 'লক করুন', 'Lock') : L(lang, 'আনলক করুন', 'Unlock'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
      });
      if (!ok) return;
      try {
        await setExamStatus(exam.id, locking ? 'locked' : 'completed');
        showToast(locking ? L(lang, 'পরীক্ষা লক করা হয়েছে।', 'Exam locked.') : L(lang, 'পরীক্ষা আনলক করা হয়েছে।', 'Exam unlocked.'), 'success');
        await renderExamsSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  container.querySelectorAll('[data-delete-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'পরীক্ষা মুছে ফেলুন', 'Delete Examination'),
        message: L(lang, 'এই পরীক্ষা ও এর সাথে যুক্ত সকল বিষয় ম্যাপিং মুছে যাবে। আপনি কি নিশ্চিত?', 'This will delete the exam and its subject mappings. Continue?'),
        confirmLabel: L(lang, 'মুছুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteExam(btn.getAttribute('data-delete-exam'));
        showToast(L(lang, 'পরীক্ষা মুছে ফেলা হয়েছে।', 'Exam deleted.'), 'success');
        await renderExamsSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
}

function bindDetailEvents(container, snapshot, exam) {
  const lang = getState().prefs.language;

  container.querySelector('#btn-back-to-exams')?.addEventListener('click', () => {
    activeExamId = null;
    renderExamListView(container, snapshot);
  });

  container.querySelector('#btn-print-exam-summary')?.addEventListener('click', () => {
    window.print();
  });

  container.querySelector('#btn-add-exam-subject')?.addEventListener('click', () => {
    openSubjectMappingModal(container, snapshot, exam, null);
  });

  container.querySelector('#btn-detail-lock')?.addEventListener('click', async () => {
    const locking = exam.status !== 'locked';
    const ok = await confirmDialog({
      title: locking ? L(lang, 'পরীক্ষা লক করুন', 'Lock Examination') : L(lang, 'পরীক্ষা আনলক করুন', 'Unlock Examination'),
      message: locking
        ? L(lang, 'লক করলে বিষয় বা নম্বর পরিবর্তন করা যাবে না।', 'Locking prevents changes to subject mappings.')
        : L(lang, 'আনলক করলে আবার পরিবর্তন করা যাবে।', 'Unlocking restores editing.'),
      confirmLabel: locking ? L(lang, 'লক করুন', 'Lock') : L(lang, 'আনলক করুন', 'Unlock'),
      cancelLabel: L(lang, 'বাতিল', 'Cancel'),
    });
    if (!ok) return;
    try {
      await setExamStatus(exam.id, locking ? 'locked' : 'completed');
      showToast(locking ? L(lang, 'পরীক্ষা লক করা হয়েছে।', 'Exam locked.') : L(lang, 'পরীক্ষা আনলক করা হয়েছে।', 'Exam unlocked.'), 'success');
      await renderExamsSetupModule(container);
    } catch (err) {
      showToast(getErrText(err, lang), 'danger');
    }
  });

  container.querySelectorAll('[data-edit-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = snapshot.examSubjects.find((s) => s.id === btn.getAttribute('data-edit-sub'));
      if (m) openSubjectMappingModal(container, snapshot, exam, m);
    });
  });

  container.querySelectorAll('[data-move-sub]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await reorderExamSubject(btn.getAttribute('data-move-sub'), btn.getAttribute('data-dir'));
        await renderExamsSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  container.querySelectorAll('[data-delete-sub]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'বিষয় সরান', 'Remove Subject'),
        message: L(lang, 'আপনি কি নিশ্চিতভাবে এই বিষয়টি পরীক্ষা থেকে সরাতে চান?', 'Remove this subject from the exam?'),
        confirmLabel: L(lang, 'মুছুন', 'Remove'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteExamSubject(btn.getAttribute('data-delete-sub'));
        showToast(L(lang, 'বিষয় মুছে ফেলা হয়েছে।', 'Subject removed.'), 'success');
        await renderExamsSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
}

export async function renderExamsSetupModule(container) {
  cachedSnapshot = await loadExamsSnapshot();
  if (activeExamId) {
    const selected = cachedSnapshot.exams.find((e) => e.id === activeExamId);
    if (selected) {
      renderExamDetailView(container, cachedSnapshot, selected);
      return;
    }
    activeExamId = null;
  }
  renderExamListView(container, cachedSnapshot);
}
