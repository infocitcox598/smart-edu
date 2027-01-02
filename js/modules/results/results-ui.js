/**
 * Smart Edu — Results & Merit Ranking Module UI
 * Three executive views powered by the single merit-rank-engine.js:
 *  1. Result Sheet (full cohort results, grade distribution, publish to SmartEduDB.results)
 *  2. Merit List (top-3 podium + full eligible ranked table honoring meritRankEnabled)
 *  3. Roll Search (live cohort-ranked individual official marksheet + print)
 */

import { escapeHtml, isSafeImageDataUrl } from '../../core/security.js';
import {
  icon,
  formatNumber,
  formatDate,
  openModal,
  showToast,
} from '../../core/utilities.js';
import { getInstitutionDisplayName } from '../../core/i18n.js';
import { navigate } from '../../router.js';
import { getState, formatPrefs } from '../../state.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import {
  loadResultsWorkspace,
  computeExamResults,
  publishExamResults,
  buildResultsCsv,
  findResultByRoll,
  groupResultsByClassForSheet,
} from './results-service.js';

let activeTab = 'sheet'; // 'sheet' | 'summary' | 'merit' | 'search'
let selectedExamId = '';
let filterClassId = '';
let filterSectionId = '';
let searchQuery = '';
let statusFilter = 'all'; // 'all' | 'passed' | 'failed' | 'absent' | 'incomplete'
let rollSearchValue = '';
let cachedWs = null;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function getErrText(err, lang) {
  if (lang === 'bn' && err?.messageBn) return err.messageBn;
  if (lang === 'en' && err?.messageEn) return err.messageEn;
  return err?.message || L(lang, 'কার্যক্রমটি সম্পন্ন করা যায়নি।', 'Operation failed.');
}

function displayEntityName(item, lang) {
  if (!item) return '—';
  if (lang === 'bn') return item.nameBn || item.name || item.nameEn || '—';
  return item.nameEn || item.name || item.nameBn || '—';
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

function getCohortStudents(ws, exam) {
  const effectiveClass = exam.classId || filterClassId;
  return ws.students.filter((stu) => {
    if (stu.status === 'archived') return false;
    if (exam.academicYearId && stu.academicYearId && stu.academicYearId !== exam.academicYearId) return false;
    if (effectiveClass && stu.classId !== effectiveClass) return false;
    if (exam.groupId && stu.groupId && stu.groupId !== exam.groupId) return false;
    return true;
  });
}

function bnOrdinalSuffix(rank) {
  const n = Number(rank);
  if (n === 1) return 'ম';
  if (n === 2 || n === 3) return 'য়';
  if (n === 4) return 'র্থ';
  if (n >= 5 && n <= 10) return 'ম';
  return 'তম';
}

function statusPillHtml(status, lang) {
  if (status === 'passed') return `<span class="mk-pill is-pass">${escapeHtml(L(lang, 'উত্তীর্ণ', 'Passed'))}</span>`;
  if (status === 'failed') return `<span class="mk-pill is-fail">${escapeHtml(L(lang, 'অকৃতকার্য', 'Failed'))}</span>`;
  if (status === 'absent') return `<span class="mk-pill is-absent">${escapeHtml(L(lang, 'অনুপস্থিত', 'Absent'))}</span>`;
  return `<span class="mk-pill is-pending">${escapeHtml(L(lang, 'অসম্পূর্ণ', 'Incomplete'))}</span>`;
}

function gradeBadgeClass(grade, status) {
  if (status === 'absent') return 'is-absent';
  if (status === 'failed' || grade === 'F') return 'is-fail';
  if (status === 'incomplete' || grade === '-') return 'is-pending';
  if (grade === 'A+') return 'is-top';
  return 'is-pass';
}

function ruleSummaryText(meritConfig, lang) {
  const basisMap = {
    gpa: 'GPA',
    totalMarks: L(lang, 'মোট নম্বর', 'Total Marks'),
    average: L(lang, 'গড় শতকরা', 'Average %'),
  };
  const tieLabel = meritConfig.tieMode === 'same'
    ? L(lang, 'সমান স্থান', 'Same Rank')
    : L(lang, 'রোল নম্বর', 'Numeric Roll');
  const modeLabel = meritConfig.customEnabled
    ? L(lang, 'কাস্টম নিয়ম', 'Custom Rule')
    : L(lang, 'ডিফল্ট নিয়ম', 'Default Rule');
  return `${modeLabel} · ${L(lang, 'ভিত্তি', 'Basis')}: ${basisMap[meritConfig.basis] || 'GPA'} · ${L(lang, 'সমান হলে', 'Tie')}: ${tieLabel}`;
}

function downloadCsvFile(csvText, fileName) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printA4SummarySheets() {
  document.body.classList.add('has-a4-summary-print');
  const cleanup = () => {
    document.body.classList.remove('has-a4-summary-print');
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => {
    window.print();
  }, 60);
  // Fallback cleanup in case afterprint does not fire on some WebViews
  setTimeout(cleanup, 4000);
}

function renderMarksheetCardHtml({ row, exam, ws, gradingSystem, meritRankEnabled, institution, lang, numFmt, prefs }) {
  const instName = getInstitutionDisplayName(institution, lang, prefs.instDisplay);
  const logoSrc = isSafeImageDataUrl(institution?.logoDataUrl) ? institution.logoDataUrl : './assets/icons/icon-96.png';
  const sigSrc = isSafeImageDataUrl(institution?.signatureDataUrl) ? institution.signatureDataUrl : '';
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const secMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)]));
  const grpMap = new Map(ws.groups.map((g) => [g.id, displayEntityName(g, lang)]));
  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));

  const visibleSubjects = (row.subjects || []).filter((sr) => !sr.excluded && sr.status !== 'exempt');

  return `
    <article class="res-marksheet">
      <header class="res-ms-header">
        <img src="${logoSrc}" alt="${escapeHtml(instName)}" class="res-ms-logo" />
        <div class="res-ms-inst">
          <h2>${escapeHtml(instName)}</h2>
          <div class="res-ms-sub">
            ${institution?.eiin ? `EIIN: ${escapeHtml(institution.eiin)}` : ''}
            ${institution?.address ? ` · ${escapeHtml(institution.address)}` : ''}
          </div>
          <div class="res-ms-exam">${escapeHtml(displayEntityName(exam, lang))}${yearMap.get(exam.academicYearId) ? ` — ${escapeHtml(yearMap.get(exam.academicYearId))}` : ''}</div>
          <div class="res-ms-kicker">${escapeHtml(L(lang, 'একাডেমিক ট্রান্সক্রিপ্ট / নম্বরপত্র', 'Academic Transcript / Marksheet'))}</div>
        </div>
      </header>

      <section class="res-ms-meta">
        <div><span>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম:', 'Student Name:'))}</span> <strong>${escapeHtml(displayEntityName(row.student, lang))}</strong></div>
        <div><span>${escapeHtml(L(lang, 'রোল নম্বর:', 'Roll No:'))}</span> <strong class="tabular-nums">${escapeHtml(formatNumber(row.roll, numFmt).replace(/,/g, ''))}</strong></div>
        <div><span>${escapeHtml(L(lang, 'শ্রেণি:', 'Class:'))}</span> <strong>${escapeHtml(classMap.get(row.student.classId) || L(lang, 'সকল শ্রেণি', 'All Classes'))}</strong></div>
        <div><span>${escapeHtml(L(lang, 'শাখা:', 'Section:'))}</span> <strong>${escapeHtml(secMap.get(row.student.sectionId) || '—')}</strong></div>
        ${row.student.studentCode ? `<div><span>${escapeHtml(L(lang, 'শিক্ষার্থী আইডি:', 'Student ID:'))}</span> <strong class="tabular-nums">${escapeHtml(row.student.studentCode)}</strong></div>` : ''}
        ${row.student.groupId ? `<div><span>${escapeHtml(L(lang, 'বিভাগ:', 'Group:'))}</span> <strong>${escapeHtml(grpMap.get(row.student.groupId) || '—')}</strong></div>` : ''}
        ${row.student.fatherName ? `<div><span>${escapeHtml(L(lang, 'পিতার নাম:', 'Father:'))}</span> <strong>${escapeHtml(row.student.fatherName)}</strong></div>` : ''}
        ${row.student.motherName ? `<div><span>${escapeHtml(L(lang, 'মাতার নাম:', 'Mother:'))}</span> <strong>${escapeHtml(row.student.motherName)}</strong></div>` : ''}
      </section>

      <div class="table-wrap">
        <table class="data-table res-ms-table">
          <thead>
            <tr>
              <th>${escapeHtml(L(lang, 'বিষয়', 'Subject'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'পূর্ণমান', 'Full'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'লিখিত', 'Written'))}</th>
              <th class="col-num">MCQ</th>
              <th class="col-num">${escapeHtml(L(lang, 'ব্যব.', 'Prac.'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'মোট', 'Obtained'))}</th>
              <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
              <th class="col-num">GP</th>
            </tr>
          </thead>
          <tbody>
            ${visibleSubjects.map((sr) => `
              <tr>
                <td>
                  <strong>${escapeHtml(sr.name)}</strong>
                  ${sr.code ? `<span class="sub-code-tag">${escapeHtml(sr.code)}</span>` : ''}
                </td>
                <td class="col-num tabular-nums">${escapeHtml(formatNumber(sr.fullMarks, numFmt))}</td>
                <td class="col-num tabular-nums">${sr.written !== null ? escapeHtml(formatNumber(sr.written, numFmt)) : '—'}</td>
                <td class="col-num tabular-nums">${sr.mcq !== null ? escapeHtml(formatNumber(sr.mcq, numFmt)) : '—'}</td>
                <td class="col-num tabular-nums">${sr.practical !== null ? escapeHtml(formatNumber(sr.practical, numFmt)) : '—'}</td>
                <td class="col-num tabular-nums"><strong>${sr.status === 'absent' ? escapeHtml(L(lang, 'অনু.', 'Ab')) : sr.obtained !== null ? escapeHtml(formatNumber(sr.obtained, numFmt)) : '—'}</strong></td>
                <td class="col-center"><span class="mk-grade-badge ${gradeBadgeClass(sr.grade, sr.status)}">${escapeHtml(sr.status === 'absent' ? L(lang, 'অনু.', 'Ab') : sr.grade)}</span></td>
                <td class="col-num tabular-nums">${sr.gp !== null ? escapeHtml(Number(sr.gp).toFixed(2)) : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <section class="res-ms-summary">
        <div class="res-ms-stat">
          <span>${escapeHtml(L(lang, 'মোট নম্বর', 'Total Marks'))}</span>
          <strong class="tabular-nums">${row.totalMarks !== null ? `${escapeHtml(formatNumber(row.totalMarks, numFmt))} / ${escapeHtml(formatNumber(row.totalFull, numFmt))}` : '—'}</strong>
        </div>
        <div class="res-ms-stat">
          <span>${escapeHtml(L(lang, 'গড় শতকরা', 'Average'))}</span>
          <strong class="tabular-nums">${row.average !== null ? `${escapeHtml(formatNumber(row.average, numFmt))}%` : '—'}</strong>
        </div>
        <div class="res-ms-stat">
          <span>GPA</span>
          <strong class="tabular-nums">${row.gpa !== null ? escapeHtml(Number(row.gpa).toFixed(2)) : '—'}</strong>
        </div>
        <div class="res-ms-stat">
          <span>${escapeHtml(L(lang, 'লেটার গ্রেড', 'Grade'))}</span>
          <strong class="res-ms-grade">${escapeHtml(row.letterGrade)}</strong>
        </div>
        ${meritRankEnabled !== false ? `
          <div class="res-ms-stat">
            <span>${escapeHtml(L(lang, 'মেধাক্রম', 'Merit Rank'))}</span>
            <strong class="tabular-nums">${escapeHtml(row.meritDisplay !== null && typeof row.meritDisplay === 'number' ? formatNumber(row.meritDisplay, numFmt) : (row.meritDisplay ?? '-'))}</strong>
          </div>
        ` : ''}
        <div class="res-ms-stat">
          <span>${escapeHtml(L(lang, 'ফলাফল', 'Result'))}</span>
          <div>${statusPillHtml(row.status, lang)}</div>
        </div>
      </section>

      <footer class="res-ms-footer">
        <div class="res-ms-sign-box">
          <div class="res-ms-sign-line"></div>
          <span>${escapeHtml(L(lang, 'শ্রেণি শিক্ষকের স্বাক্ষর', 'Class Teacher'))}</span>
        </div>
        <div class="res-ms-sign-box">
          <div class="res-ms-sign-line"></div>
          <span>${escapeHtml(L(lang, 'অভিভাবকের স্বাক্ষর', 'Guardian'))}</span>
        </div>
        <div class="res-ms-sign-box">
          ${sigSrc ? `<img src="${sigSrc}" alt="Signature" class="res-ms-sig-img" />` : '<div class="res-ms-sign-spacer"></div>'}
          <div class="res-ms-sign-line"></div>
          <span>${escapeHtml(L(lang, 'প্রধান শিক্ষকের স্বাক্ষর', 'Principal / Headteacher'))}</span>
        </div>
      </footer>
      <div class="res-ms-grading-foot">${escapeHtml(displayEntityName(gradingSystem, lang))}</div>
    </article>
  `;
}

function openMarksheetModal(row, exam, ws, gradingSystem, meritRankEnabled) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  openModal({
    title: L(lang, 'ব্যক্তিগত নম্বরপত্র (Marksheet)', 'Student Marksheet'),
    maxWidth: '820px',
    bodyHtml: `
      <div class="res-printable-modal">
        ${renderMarksheetCardHtml({
          row,
          exam,
          ws,
          gradingSystem,
          meritRankEnabled,
          institution: state.institution,
          lang,
          numFmt,
          prefs,
        })}
      </div>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বন্ধ করুন', 'Close'))}</button>
      <button type="button" class="btn btn-primary" id="ms-print-btn">${icon('fileText', 'icon-sm')} ${escapeHtml(L(lang, 'প্রিন্ট মার্কশিট', 'Print Marksheet'))}</button>
    `,
    onMount: (root) => {
      document.body.classList.add('has-printable-modal');
      root.querySelector('#ms-print-btn')?.addEventListener('click', () => window.print());
    },
    onClose: () => {
      document.body.classList.remove('has-printable-modal');
    },
  });
}

function renderKpiStrip(stats, lang, numFmt) {
  const cards = [
    { label: L(lang, 'মোট শিক্ষার্থী', 'Total Students'), value: stats.totalStudents, iconName: 'users', tone: 'kpi-tone-navy', meta: L(lang, `ফলাফলপ্রাপ্ত: ${formatNumber(stats.gradedTotal, numFmt)}`, `Graded: ${stats.gradedTotal}`) },
    { label: L(lang, 'উত্তীর্ণ / পাশের হার', 'Passed / Pass Rate'), value: `${formatNumber(stats.passRate, numFmt)}%`, isRaw: true, iconName: 'checkCircle', tone: 'kpi-tone-green', meta: L(lang, `উত্তীর্ণ: ${formatNumber(stats.passedCount, numFmt)} জন`, `Passed: ${stats.passedCount}`) },
    { label: L(lang, 'অকৃতকার্য / অনুপস্থিত', 'Failed / Absent'), value: stats.failedCount + stats.absentCount, iconName: 'alertTriangle', tone: 'kpi-tone-gold', meta: L(lang, `ফেল: ${formatNumber(stats.failedCount, numFmt)} · অনু: ${formatNumber(stats.absentCount, numFmt)}`, `Fail: ${stats.failedCount} · Abs: ${stats.absentCount}`) },
    { label: L(lang, 'সর্বোচ্চ নম্বর ও A+', 'Highest & A+'), value: formatNumber(stats.highestTotal, numFmt), isRaw: true, iconName: 'award', tone: 'kpi-tone-blue', meta: L(lang, `A+ প্রাপ্ত: ${formatNumber(stats.aPlusCount, numFmt)} · গড়: ${formatNumber(stats.averagePercent, numFmt)}%`, `A+: ${stats.aPlusCount} · Avg: ${stats.averagePercent}%`) },
  ];

  return `
    <div class="mk-kpi-grid no-print">
      ${cards.map((c) => `
        <div class="exam-kpi-card ${c.tone}">
          <div class="exam-kpi-top">
            <span class="exam-kpi-label">${escapeHtml(c.label)}</span>
            <span class="kpi-icon">${icon(c.iconName, 'icon-sm')}</span>
          </div>
          <div class="exam-kpi-value tabular-nums">${escapeHtml(c.isRaw ? c.value : formatNumber(c.value, numFmt))}</div>
          <div class="exam-kpi-meta tabular-nums">${escapeHtml(c.meta)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderGradeDistBar(stats, gradingSystem, lang, numFmt) {
  const scaleGrades = Array.isArray(gradingSystem?.scale) && gradingSystem.scale.length > 0
    ? gradingSystem.scale.map((s) => s.grade)
    : ['A+', 'A', 'A-', 'B', 'C', 'D', 'F'];
  const uniqueGrades = Array.from(new Set(scaleGrades));

  return `
    <div class="res-grade-dist no-print">
      <span class="res-dist-label">${escapeHtml(L(lang, 'গ্রেড বিন্যাস:', 'Grade Distribution:'))}</span>
      <div class="res-dist-chips">
        ${uniqueGrades.map((g) => {
          const count = stats.gradeCounts[g] || 0;
          return `
            <span class="res-dist-chip ${g === 'F' ? 'is-fail' : g === 'A+' ? 'is-top' : ''}">
              <strong>${escapeHtml(g)}</strong>
              <span class="tabular-nums">${escapeHtml(formatNumber(count, numFmt))}</span>
            </span>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderTabBody(container, ws, exam, computed, gradingSystem) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);
  const meritEnabled = computed.meritConfig.meritRankEnabled !== false;
  const host = container.querySelector('#res-tab-host');
  if (!host) return;

  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const secMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)]));
  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));

  if (activeTab === 'summary') {
    const visibleRows = computed.rows.filter((r) => !filterSectionId || r.student?.sectionId === filterSectionId);
    const classGroups = groupResultsByClassForSheet(visibleRows, ws.classes, lang);
    const instName = getInstitutionDisplayName(state.institution, lang, prefs.instDisplay);
    const instAddress = String(state.institution?.address || '').trim();
    const logoSrc = isSafeImageDataUrl(state.institution?.logoDataUrl) ? state.institution.logoDataUrl : '';
    const sigSrc = isSafeImageDataUrl(state.institution?.signatureDataUrl) ? state.institution.signatureDataUrl : '';
    const examName = `${displayEntityName(exam, lang)}${yearMap.get(exam.academicYearId) ? ` — ${yearMap.get(exam.academicYearId)}` : ''}`;
    const sectionLabel = filterSectionId ? (secMap.get(filterSectionId) || '') : '';

    host.innerHTML = `
      <div class="stack-md">
        <div class="card no-print res-a4-toolbar">
          <div class="res-a4-toolbar-info">
            <strong>${escapeHtml(L(lang, 'শিক্ষার্থীদের ফলাফল বিবরণী (A4 Portrait)', 'Class-wise Result Summary Sheet (A4 Portrait)'))}</strong>
            <span class="acad-subtext">${escapeHtml(L(
              lang,
              `মোট ${formatNumber(classGroups.length, numFmt)}টি শ্রেণি · ${formatNumber(visibleRows.length, numFmt)} জন শিক্ষার্থী`,
              `${classGroups.length} class sheet(s) · ${visibleRows.length} student(s)`,
            ))}</span>
          </div>
          <button type="button" class="btn btn-primary" id="res-a4-print-btn" ${visibleRows.length === 0 ? 'disabled' : ''}>
            ${icon('fileText', 'icon-sm')}
            ${escapeHtml(L(lang, 'প্রিন্ট / PDF (A4)', 'Print / PDF (A4)'))}
          </button>
        </div>

        ${visibleRows.length === 0 ? `
          <div class="card">
            <div class="empty-state" style="padding:36px 16px;">
              <div class="empty-state-title">${escapeHtml(L(lang, 'এই ফিল্টারে কোনো ফলাফল নেই', 'No results match this filter'))}</div>
            </div>
          </div>
        ` : `
          <div class="res-a4-viewport">
            <div class="res-a4-pages">
              ${classGroups.map((grp) => {
                const passedCount = grp.rows.filter((r) => r.status === 'passed').length;
                const failedCount = grp.rows.filter((r) => r.status === 'failed').length;
                const absentCount = grp.rows.filter((r) => r.status === 'absent').length;
                const classHeading = `${grp.className}${sectionLabel ? ` (${sectionLabel})` : ''}`;
                return `
                  <article class="res-a4-sheet">
                    <header class="res-a4-header">
                      ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(instName)}" class="res-a4-logo" />` : ''}
                      <h2 class="res-a4-inst">${escapeHtml(instName)}</h2>
                      ${instAddress ? `<div class="res-a4-address">${escapeHtml(instAddress)}</div>` : ''}
                      <div class="res-a4-exam">${escapeHtml(examName)}</div>
                      <div class="res-a4-meta-bar">
                        <span><strong>${escapeHtml(L(lang, 'ফলাফল বিবরণী', 'Result Summary Sheet'))}</strong></span>
                        <span>${escapeHtml(L(lang, 'শ্রেণি:', 'Class:'))} <strong>${escapeHtml(classHeading)}</strong></span>
                      </div>
                    </header>

                    <table class="res-a4-table">
                      <thead>
                        <tr>
                          <th class="col-center" style="width:12%;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                          <th style="width:44%;">${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                          <th class="col-center" style="width:16%;">${escapeHtml(L(lang, 'মোট নম্বর', 'Total Marks'))}</th>
                          <th class="col-center" style="width:14%;">${escapeHtml(L(lang, 'জিপিএ', 'GPA'))}</th>
                          <th class="col-center" style="width:14%;">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${grp.rows.map((r) => `
                          <tr>
                            <td class="col-center tabular-nums"><strong>${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</strong></td>
                            <td>${escapeHtml(displayEntityName(r.student, lang))}</td>
                            <td class="col-center tabular-nums">${r.totalMarks !== null ? escapeHtml(formatNumber(r.totalMarks, numFmt)) : '—'}</td>
                            <td class="col-center tabular-nums">${r.gpa !== null ? escapeHtml(Number(r.gpa).toFixed(2)) : '—'}</td>
                            <td class="col-center"><strong>${escapeHtml(r.letterGrade || '—')}</strong></td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>

                    <div class="res-a4-stats">
                      <span>${escapeHtml(L(lang, 'মোট শিক্ষার্থী:', 'Total:'))} <strong class="tabular-nums">${escapeHtml(formatNumber(grp.rows.length, numFmt))}</strong></span>
                      <span>${escapeHtml(L(lang, 'উত্তীর্ণ:', 'Passed:'))} <strong class="tabular-nums">${escapeHtml(formatNumber(passedCount, numFmt))}</strong></span>
                      <span>${escapeHtml(L(lang, 'অকৃতকার্য:', 'Failed:'))} <strong class="tabular-nums">${escapeHtml(formatNumber(failedCount, numFmt))}</strong></span>
                      <span>${escapeHtml(L(lang, 'অনুপস্থিত:', 'Absent:'))} <strong class="tabular-nums">${escapeHtml(formatNumber(absentCount, numFmt))}</strong></span>
                    </div>

                    <footer class="res-a4-footer">
                      <div class="res-a4-sign">
                        <div class="res-a4-sign-space"></div>
                        <div class="res-a4-sign-line"></div>
                        <span>${escapeHtml(L(lang, 'শ্রেণি শিক্ষকের স্বাক্ষর', 'Class Teacher'))}</span>
                      </div>
                      <div class="res-a4-sign">
                        ${sigSrc ? `<img src="${sigSrc}" alt="Signature" class="res-a4-sig-img" />` : '<div class="res-a4-sign-space"></div>'}
                        <div class="res-a4-sign-line"></div>
                        <span>${escapeHtml(L(lang, 'প্রধান শিক্ষকের স্বাক্ষর', 'Principal / Headteacher'))}</span>
                      </div>
                    </footer>
                  </article>
                `;
              }).join('')}
            </div>
          </div>
        `}
      </div>
    `;

    host.querySelector('#res-a4-print-btn')?.addEventListener('click', () => {
      printA4SummarySheets();
    });
    return;
  }

  if (activeTab === 'sheet') {
    const q = searchQuery.trim().toLowerCase();
    const visible = computed.rows.filter((r) => {
      if (filterSectionId && r.student?.sectionId !== filterSectionId) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.roll} ${r.student.studentCode || ''} ${r.student.nameBn || ''} ${r.student.nameEn || ''} ${r.student.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    host.innerHTML = `
      <div class="card mk-grid-card">
        <div class="mk-toolbar no-print">
          <div class="mk-search-wrap">
            <input id="res-search" class="form-input mk-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(L(lang, 'রোল বা নাম খুঁজুন...', 'Search roll or name...'))}" />
          </div>
          <div class="mk-filter-pills">
            ${[
              ['all', L(lang, 'সকল', 'All')],
              ['passed', L(lang, 'উত্তীর্ণ', 'Passed')],
              ['failed', L(lang, 'অকৃতকার্য', 'Failed')],
              ['absent', L(lang, 'অনুপস্থিত', 'Absent')],
              ['incomplete', L(lang, 'অসম্পূর্ণ', 'Incomplete')],
            ].map(([key, label]) => `
              <button type="button" class="mk-filter-btn ${statusFilter === key ? 'is-active' : ''}" data-res-filter="${key}">${escapeHtml(label)}</button>
            `).join('')}
          </div>
        </div>

        ${visible.length === 0 ? `
          <div class="empty-state" style="padding:36px 16px;">
            <div class="empty-state-title">${escapeHtml(L(lang, 'এই ফিল্টারে কোনো ফলাফল নেই', 'No results match this filter'))}</div>
          </div>
        ` : `
          <div class="table-wrap mk-table-wrap">
            <table class="data-table res-table">
              <thead>
                <tr>
                  <th class="col-center" style="width:68px;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                  <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                  <th>${escapeHtml(L(lang, 'শ্রেণি / শাখা', 'Class / Section'))}</th>
                  ${meritEnabled ? `<th class="col-center">${escapeHtml(L(lang, 'মেধাক্রম', 'Rank'))}</th>` : ''}
                  <th class="col-num">${escapeHtml(L(lang, 'মোট নম্বর', 'Total'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'গড় %', 'Avg %'))}</th>
                  <th class="col-num">GPA</th>
                  <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
                  <th class="col-center">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
                  <th class="col-num no-print">${escapeHtml(L(lang, 'নম্বরপত্র', 'Sheet'))}</th>
                </tr>
              </thead>
              <tbody>
                ${visible.map((r) => `
                  <tr>
                    <td class="col-center tabular-nums"><strong>${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</strong></td>
                    <td>
                      <div class="mk-student-name">${escapeHtml(displayEntityName(r.student, lang))}</div>
                      ${r.student.studentCode ? `<div class="acad-subtext">${escapeHtml(r.student.studentCode)}</div>` : ''}
                    </td>
                    <td class="acad-subtext">
                      ${escapeHtml(classMap.get(r.student.classId) || L(lang, 'সকল শ্রেণি', 'All Classes'))}${r.student.sectionId ? ` · ${escapeHtml(secMap.get(r.student.sectionId) || '')}` : ''}
                    </td>
                    ${meritEnabled ? `
                      <td class="col-center tabular-nums">
                        ${r.meritEligible && r.meritRank !== null
                          ? `<span class="res-rank-badge ${r.meritRank <= 3 ? 'is-top3' : ''}">${escapeHtml(formatNumber(r.meritRank, numFmt))}</span>`
                          : `<span class="text-muted">${escapeHtml(r.meritDisplay ?? '-')}</span>`
                        }
                      </td>
                    ` : ''}
                    <td class="col-num tabular-nums"><strong>${r.totalMarks !== null ? escapeHtml(formatNumber(r.totalMarks, numFmt)) : '—'}</strong></td>
                    <td class="col-num tabular-nums">${r.average !== null ? `${escapeHtml(formatNumber(r.average, numFmt))}%` : '—'}</td>
                    <td class="col-num tabular-nums"><strong>${r.gpa !== null ? escapeHtml(Number(r.gpa).toFixed(2)) : '—'}</strong></td>
                    <td class="col-center"><span class="mk-grade-badge ${gradeBadgeClass(r.letterGrade, r.status)}">${escapeHtml(r.letterGrade)}</span></td>
                    <td class="col-center">${statusPillHtml(r.status, lang)}</td>
                    <td class="col-num no-print">
                      <button type="button" class="btn btn-outline btn-sm" data-res-ms="${escapeHtml(r.studentId)}">${escapeHtml(L(lang, 'মার্কশিট', 'Marksheet'))}</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;

    host.querySelector('#res-search')?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderTabBody(container, ws, exam, computed, gradingSystem);
      const next = host.querySelector('#res-search');
      if (next) {
        next.focus();
        const len = next.value.length;
        next.setSelectionRange(len, len);
      }
    });
    host.querySelectorAll('[data-res-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = btn.getAttribute('data-res-filter');
        renderTabBody(container, ws, exam, computed, gradingSystem);
      });
    });
    host.querySelectorAll('[data-res-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = computed.rows.find((r) => r.studentId === btn.getAttribute('data-res-ms'));
        if (target) openMarksheetModal(target, exam, ws, gradingSystem, meritEnabled);
      });
    });
    return;
  }

  if (activeTab === 'merit') {
    if (!meritEnabled) {
      host.innerHTML = `
        <div class="card">
          <div class="empty-state">
            <div class="empty-state-icon">${icon('award')}</div>
            <div class="empty-state-title">${escapeHtml(L(lang, 'মেধাক্রম প্রদর্শন বন্ধ রাখা হয়েছে', 'Merit ranking is currently disabled'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'প্রতিষ্ঠান সেটিংস থেকে মেধাক্রম চালু করলে এখানে মেধা তালিকা দেখা যাবে।', 'Enable merit ranking in Institution Settings to display positions here.'))}</div>
            <button type="button" class="btn btn-primary" id="res-goto-merit">${escapeHtml(L(lang, 'মেধাক্রম সেটিংস', 'Merit Settings'))}</button>
          </div>
        </div>
      `;
      host.querySelector('#res-goto-merit')?.addEventListener('click', () => navigate('merit-ranking'));
      return;
    }

    const list = filterSectionId
      ? computed.meritList.filter((r) => r.student?.sectionId === filterSectionId)
      : computed.meritList;
    const top3 = list.slice(0, 3);

    host.innerHTML = `
      <div class="stack-md">
        <div class="res-rule-banner no-print">
          <span>${icon('award', 'icon-sm')} <strong>${escapeHtml(ruleSummaryText(computed.meritConfig, lang))}</strong></span>
          <button type="button" class="btn btn-outline btn-sm" id="res-goto-merit">${escapeHtml(L(lang, 'নিয়ম পরিবর্তন', 'Configure Rules'))}</button>
        </div>

        ${list.length === 0 ? `
          <div class="card">
            <div class="empty-state">
              <div class="empty-state-title">${escapeHtml(L(lang, 'মেধাক্রমের জন্য উত্তীর্ণ শিক্ষার্থী পাওয়া যায়নি', 'No eligible passed students for merit list'))}</div>
              <div class="empty-state-desc">${escapeHtml(L(lang, 'অকৃতকার্য বা অনুপস্থিত শিক্ষার্থীরা মেধাক্রমে অন্তর্ভুক্ত হয় না।', 'Only passed students with valid marks are ranked in the merit list.'))}</div>
            </div>
          </div>
        ` : `
          <div class="res-podium-grid">
            ${top3.map((r, idx) => `
              <div class="res-podium-card is-pos-${Math.min(3, r.meritRank || idx + 1)}">
                <div class="res-podium-rank tabular-nums">${escapeHtml(formatNumber(r.meritRank, numFmt))}${lang === 'bn' ? bnOrdinalSuffix(r.meritRank) : ''}</div>
                <div class="res-podium-name">${escapeHtml(displayEntityName(r.student, lang))}</div>
                <div class="acad-subtext tabular-nums">${escapeHtml(L(lang, 'রোল', 'Roll'))}: ${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</div>
                <div class="res-podium-metrics tabular-nums">
                  <span>GPA <strong>${escapeHtml(Number(r.gpa).toFixed(2))}</strong></span>
                  <span>${escapeHtml(L(lang, 'মোট', 'Total'))} <strong>${escapeHtml(formatNumber(r.totalMarks, numFmt))}</strong></span>
                  <span><strong>${escapeHtml(formatNumber(r.average, numFmt))}%</strong></span>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="card mk-grid-card">
            <div class="table-wrap mk-table-wrap">
              <table class="data-table res-table">
                <thead>
                  <tr>
                    <th class="col-center" style="width:90px;">${escapeHtml(L(lang, 'মেধাক্রম', 'Position'))}</th>
                    <th class="col-center" style="width:68px;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                    <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                    <th class="col-num">${escapeHtml(L(lang, 'মোট নম্বর', 'Total Marks'))}</th>
                    <th class="col-num">${escapeHtml(L(lang, 'গড় %', 'Average %'))}</th>
                    <th class="col-num">GPA</th>
                    <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
                    <th class="col-num no-print">${escapeHtml(L(lang, 'নম্বরপত্র', 'Sheet'))}</th>
                  </tr>
                </thead>
                <tbody>
                  ${list.map((r) => `
                    <tr>
                      <td class="col-center tabular-nums"><span class="res-rank-badge ${r.meritRank <= 3 ? 'is-top3' : ''}">${escapeHtml(formatNumber(r.meritRank, numFmt))}</span></td>
                      <td class="col-center tabular-nums">${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</td>
                      <td><strong>${escapeHtml(displayEntityName(r.student, lang))}</strong></td>
                      <td class="col-num tabular-nums"><strong>${escapeHtml(formatNumber(r.totalMarks, numFmt))}</strong></td>
                      <td class="col-num tabular-nums">${escapeHtml(formatNumber(r.average, numFmt))}%</td>
                      <td class="col-num tabular-nums"><strong>${escapeHtml(Number(r.gpa).toFixed(2))}</strong></td>
                      <td class="col-center"><span class="mk-grade-badge ${gradeBadgeClass(r.letterGrade, r.status)}">${escapeHtml(r.letterGrade)}</span></td>
                      <td class="col-num no-print"><button type="button" class="btn btn-outline btn-sm" data-res-ms="${escapeHtml(r.studentId)}">${escapeHtml(L(lang, 'মার্কশিট', 'Marksheet'))}</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `}
      </div>
    `;

    host.querySelector('#res-goto-merit')?.addEventListener('click', () => navigate('merit-ranking'));
    host.querySelectorAll('[data-res-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = computed.rows.find((r) => r.studentId === btn.getAttribute('data-res-ms'));
        if (target) openMarksheetModal(target, exam, ws, gradingSystem, meritEnabled);
      });
    });
    return;
  }

  // Roll Search tab
  const matchedRow = findResultByRoll(computed.rows, rollSearchValue);
  host.innerHTML = `
    <div class="stack-md">
      <div class="card no-print">
        <form id="res-roll-form" class="res-roll-bar">
          <div class="form-field" style="flex:1;max-width:340px;">
            <label class="form-label" for="res-roll-input">${escapeHtml(L(lang, 'রোল নম্বর লিখুন (বাংলা বা ইংরেজি)', 'Enter Roll Number (Bengali or English)'))}</label>
            <input id="res-roll-input" class="form-input" type="text" inputmode="numeric" value="${escapeHtml(rollSearchValue)}" placeholder="যেমন: 1 বা ১" />
          </div>
          <button type="submit" class="btn btn-primary" style="align-self:flex-end;">${escapeHtml(L(lang, 'ফলাফল খুঁজুন', 'Search Result'))}</button>
          ${matchedRow ? `<button type="button" class="btn btn-outline" id="res-roll-print" style="align-self:flex-end;">${icon('fileText', 'icon-sm')} ${escapeHtml(L(lang, 'প্রিন্ট', 'Print'))}</button>` : ''}
        </form>
      </div>

      ${!rollSearchValue.trim() ? `
        <div class="card">
          <div class="empty-state" style="padding:36px 16px;">
            <div class="empty-state-title">${escapeHtml(L(lang, 'শিক্ষার্থীর রোল নম্বর লিখে ফলাফল দেখুন', 'Enter a student roll number to view full marksheet'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'মেধাক্রম সম্পূর্ণ শ্রেণি ও পরীক্ষার সকল শিক্ষার্থীর ওপর ভিত্তি করে স্বয়ংক্রিয়ভাবে নির্ণয় করা হবে।', 'Merit rank is always computed across the full session, class, and exam cohort.'))}</div>
          </div>
        </div>
      ` : !matchedRow ? `
        <div class="card">
          <div class="empty-state" style="padding:36px 16px;">
            <div class="empty-state-title">${escapeHtml(L(lang, `রোল “${rollSearchValue}”-এর কোনো ফলাফল পাওয়া যায়নি`, `No student found with roll "${rollSearchValue}"`))}</div>
          </div>
        </div>
      ` : renderMarksheetCardHtml({
        row: matchedRow,
        exam,
        ws,
        gradingSystem,
        meritRankEnabled: meritEnabled,
        institution: state.institution,
        lang,
        numFmt,
        prefs,
      })}
    </div>
  `;

  host.querySelector('#res-roll-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    rollSearchValue = host.querySelector('#res-roll-input')?.value || '';
    renderTabBody(container, ws, exam, computed, gradingSystem);
  });
  host.querySelector('#res-roll-print')?.addEventListener('click', () => window.print());
}

export async function renderResultsWorkspace(container, { reloadDb = true } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  if (reloadDb || !cachedWs) {
    cachedWs = await loadResultsWorkspace();
  }
  const ws = cachedWs;
  const exam = getSelectedExam(ws);
  const examSubjects = exam ? ws.examSubjects.filter((m) => m.examId === exam.id) : [];
  const gradingSystem = exam ? getExamGradingSystem(ws, exam) : null;
  const students = exam ? getCohortStudents(ws, exam) : [];

  const computed = exam
    ? computeExamResults({
        exam,
        examSubjects,
        students,
        marks: ws.marks,
        gradingSystem,
        institution: state.institution,
      })
    : null;

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const cls = exam?.classId || filterClassId;
    return !cls || s.classId === cls;
  });

  const lastPublished = exam
    ? ws.results.find((r) => r.examId === exam.id && r.publishedAt)?.publishedAt || null
    : null;

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'ফলাফল ও মেধাক্রম', 'Results & Merit List'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'স্বয়ংক্রিয় GPA, লেটার গ্রেড, মেধাক্রম নির্ণয়, রোলভিত্তিক নম্বরপত্র ও Excel-বান্ধব CSV এক্সপোর্ট।', 'Automated GPA, letter grades, merit ranking, roll-based marksheets, and CSV export.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="res-csv-btn" ${!computed || computed.rows.length === 0 ? 'disabled' : ''}>
            ${icon('download', 'icon-sm')}
            ${escapeHtml(L(lang, 'CSV এক্সপোর্ট', 'Export CSV'))}
          </button>
          <button type="button" class="btn btn-outline" id="res-print-btn" ${!computed || computed.rows.length === 0 ? 'disabled' : ''}>
            ${icon('fileText', 'icon-sm')}
            ${escapeHtml(L(lang, 'প্রিন্ট', 'Print'))}
          </button>
          <button type="button" class="btn btn-primary" id="res-publish-btn" ${!computed || computed.stats.gradedTotal === 0 ? 'disabled' : ''}>
            ${icon('checkCircle', 'icon-sm')}
            ${escapeHtml(L(lang, 'ফলাফল প্রকাশ / আপডেট', 'Publish Results'))}
          </button>
        </div>
      </div>

      ${!exam ? `
        <div class="card">
          <div class="empty-state">
            <div class="empty-state-icon">${icon('award')}</div>
            <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো কোনো পরীক্ষা নেই', 'No examinations found'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'ফলাফল প্রক্রিয়াকরণ শুরু করতে প্রথমে পরীক্ষা তৈরি করুন, বিষয় যুক্ত করুন ও নম্বর এন্ট্রি করুন।', 'Create an exam, configure subjects, and enter marks to process results.'))}</div>
            <button type="button" class="btn btn-primary" id="res-goto-exams">${escapeHtml(L(lang, 'পরীক্ষা মেনুতে যান', 'Open Examinations'))}</button>
          </div>
        </div>
      ` : `
        <div class="card mk-selector-card no-print">
          <div class="res-tabs-bar" role="tablist">
            <button type="button" class="mk-mode-tab ${activeTab === 'sheet' ? 'is-active' : ''}" data-res-tab="sheet">
              ${icon('clipboardList', 'icon-sm')}
              ${escapeHtml(L(lang, 'ফলাফল তালিকা', 'Result Sheet'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'summary' ? 'is-active' : ''}" data-res-tab="summary">
              ${icon('fileText', 'icon-sm')}
              ${escapeHtml(L(lang, 'ফলাফল বিবরণী (A4)', 'Summary Sheet (A4)'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'merit' ? 'is-active' : ''}" data-res-tab="merit">
              ${icon('award', 'icon-sm')}
              ${escapeHtml(L(lang, 'মেধাক্রম', 'Merit List'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'search' ? 'is-active' : ''}" data-res-tab="search">
              ${icon('users', 'icon-sm')}
              ${escapeHtml(L(lang, 'রোল অনুসন্ধান', 'Roll Search'))}
            </button>
          </div>

          <div class="mk-filter-grid">
            <div class="form-field">
              <label class="form-label" for="res-exam-sel">${escapeHtml(L(lang, 'পরীক্ষা নির্বাচন', 'Examination'))}</label>
              <select id="res-exam-sel" class="form-select">
                ${ws.exams.map((e) => {
                  const yr = yearMap.get(e.academicYearId) || '';
                  const cls = e.classId ? (classMap.get(e.classId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');
                  return `<option value="${escapeHtml(e.id)}" ${e.id === exam.id ? 'selected' : ''}>${escapeHtml(displayEntityName(e, lang))} (${escapeHtml(yr)} · ${escapeHtml(cls)})</option>`;
                }).join('')}
              </select>
            </div>
            ${!exam.classId && ws.classes.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="res-class-sel">${escapeHtml(L(lang, 'শ্রেণি ফিল্টার', 'Class Filter'))}</label>
                <select id="res-class-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শ্রেণি —', '— All Classes —'))}</option>
                  ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            ${sectionsForFilter.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="res-sec-sel">${escapeHtml(L(lang, 'শাখা ফিল্টার', 'Section Filter'))}</label>
                <select id="res-sec-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— All Sections —'))}</option>
                  ${sectionsForFilter.map((s) => `<option value="${escapeHtml(s.id)}" ${filterSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
          </div>

          <div class="mk-context-strip">
            <span class="mk-ctx-item">${icon('award', 'icon-sm')} <strong>${escapeHtml(displayEntityName(gradingSystem, lang))}</strong></span>
            ${lastPublished ? `<span class="mk-ctx-item">${icon('checkCircle', 'icon-sm')} ${escapeHtml(L(lang, 'সর্বশেষ প্রকাশিত:', 'Published:'))} <strong>${escapeHtml(formatDate(lastPublished, { ...prefs, includeTime: true }))}</strong></span>` : ''}
          </div>
        </div>

        ${computed.rows.length === 0 ? `
          <div class="card">
            <div class="empty-state">
              <div class="empty-state-icon">${icon('edit')}</div>
              <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো নম্বর এন্ট্রি করা হয়নি', 'No student marks available yet'))}</div>
              <div class="empty-state-desc">${escapeHtml(L(lang, 'ফলাফল দেখার জন্য আগে শিক্ষার্থী ও তাদের পরীক্ষার নম্বর এন্ট্রি করুন।', 'Add students and enter exam marks first to compute results.'))}</div>
              <button type="button" class="btn btn-primary" id="res-goto-marks">${escapeHtml(L(lang, 'নম্বর এন্ট্রি করুন', 'Open Marks Entry'))}</button>
            </div>
          </div>
        ` : `
          ${renderKpiStrip(computed.stats, lang, numFmt)}
          ${renderGradeDistBar(computed.stats, gradingSystem, lang, numFmt)}
          <div id="res-tab-host"></div>
        `}
      `}
    </div>
  `;

  container.querySelector('#res-goto-exams')?.addEventListener('click', () => navigate('exams'));
  container.querySelector('#res-goto-marks')?.addEventListener('click', () => navigate('marks'));
  container.querySelector('#res-print-btn')?.addEventListener('click', () => {
    if (activeTab === 'summary') printA4SummarySheets();
    else window.print();
  });

  container.querySelector('#res-csv-btn')?.addEventListener('click', () => {
    if (!computed || computed.rows.length === 0) return;
    const exportRows = filterSectionId
      ? computed.rows.filter((r) => r.student?.sectionId === filterSectionId)
      : computed.rows;
    const csv = buildResultsCsv(exportRows, { meritRankEnabled: computed.meritConfig.meritRankEnabled });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(csv, `smart-edu-results-${stamp}.csv`);
    showToast(L(lang, 'ফলাফল CSV ফাইল ডাউনলোড হয়েছে।', 'Results CSV exported.'), 'success');
  });

  container.querySelector('#res-publish-btn')?.addEventListener('click', async () => {
    if (!exam || !computed) return;
    try {
      const res = await publishExamResults({ exam, computed });
      showToast(
        L(
          lang,
          `${res.published} জন শিক্ষার্থীর ফলাফল সফলভাবে সংরক্ষিত ও প্রকাশিত হয়েছে।`,
          `Published ${res.published} student result(s).`,
        ),
        'success',
      );
      await renderResultsWorkspace(container, { reloadDb: true });
    } catch (err) {
      showToast(getErrText(err, lang), 'danger');
    }
  });

  container.querySelectorAll('[data-res-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-res-tab');
      renderResultsWorkspace(container, { reloadDb: false });
    });
  });

  container.querySelector('#res-exam-sel')?.addEventListener('change', (e) => {
    selectedExamId = e.target.value;
    filterClassId = '';
    filterSectionId = '';
    renderResultsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#res-class-sel')?.addEventListener('change', (e) => {
    filterClassId = e.target.value;
    filterSectionId = '';
    renderResultsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#res-sec-sel')?.addEventListener('change', (e) => {
    filterSectionId = e.target.value;
    renderResultsWorkspace(container, { reloadDb: false });
  });

  if (exam && computed && computed.rows.length > 0) {
    renderTabBody(container, ws, exam, computed, gradingSystem);
  }
}
