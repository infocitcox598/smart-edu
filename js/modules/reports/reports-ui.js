/**
 * Smart Edu — Executive Reports & Tabulation Module UI
 * Four printable, CSV-exportable views sharing the single results-service.js
 * and merit-rank-engine.js calculations:
 *  1. Tabulation Sheet (A4 Landscape, full subject matrix, merit rank conditional)
 *  2. Subject Analysis (per-subject pass rate bars, avg, highest/lowest, A+)
 *  3. Merit List Report (official printable ranking sheet honoring meritRankEnabled)
 *  4. Result Summary (pass/fail distribution, grade bars, section comparison)
 */

import { escapeHtml, isSafeImageDataUrl } from '../../core/security.js';
import { icon, formatNumber, formatDate, showToast } from '../../core/utilities.js';
import { getInstitutionDisplayName } from '../../core/i18n.js';
import { getNoMarkDisplayLabel } from '../../core/storage.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { navigate } from '../../router.js';
import { getState, formatPrefs } from '../../state.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import { loadResultsWorkspace, computeExamResults } from '../results/results-service.js';
import {
  filterReportRows,
  computeSubjectAnalysis,
  computeSectionSummary,
  computeSliceStats,
  buildTabulationCsv,
  buildSubjectAnalysisCsv,
  buildMeritReportCsv,
} from './reports-service.js';

let activeTab = 'tabulation'; // 'tabulation' | 'subjects' | 'merit' | 'summary'
let selectedExamId = '';
let filterClassId = '';
let filterSectionId = '';
let cachedWs = null;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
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

function gradeBadgeClass(grade, status) {
  if (status === 'absent') return 'is-absent';
  if (status === 'failed' || grade === 'F') return 'is-fail';
  if (status === 'incomplete' || grade === '-') return 'is-pending';
  if (grade === 'A+') return 'is-top';
  return 'is-pass';
}

function statusLabel(status, lang) {
  if (status === 'passed') return L(lang, 'উত্তীর্ণ', 'Pass');
  if (status === 'failed') return L(lang, 'ফেল', 'Fail');
  if (status === 'absent') return L(lang, 'অনু', 'Abs');
  return L(lang, 'অসম্পূর্ণ', 'Pend');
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

function applyPrintOrientation(orientation = 'portrait') {
  let styleEl = document.getElementById('rpt-page-orient');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'rpt-page-orient';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@media print { @page { size: A4 ${orientation}; margin: ${orientation === 'landscape' ? '9mm' : '12mm'}; } }`;
}

function renderReportDocHeader({ titleBn, titleEn, exam, ws, institution, sectionLabel, lang, prefs }) {
  const instName = getInstitutionDisplayName(institution, lang, prefs.instDisplay);
  const logoSrc = isSafeImageDataUrl(institution?.logoDataUrl) ? institution.logoDataUrl : './assets/icons/icon-96.png';
  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const classLabel = exam.classId
    ? classMap.get(exam.classId) || ''
    : (filterClassId ? classMap.get(filterClassId) || '' : L(lang, 'সকল শ্রেণি', 'All Classes'));
  const yr = yearMap.get(exam.academicYearId) || '';
  const printedAt = formatDate(new Date().toISOString(), { ...prefs, includeTime: true });

  return `
    <header class="rpt-doc-header">
      <img src="${logoSrc}" alt="${escapeHtml(instName)}" class="rpt-doc-logo" />
      <div class="rpt-doc-inst">
        <h2>${escapeHtml(instName)}</h2>
        <div class="rpt-doc-sub">
          ${institution?.eiin ? `EIIN: ${escapeHtml(institution.eiin)}` : ''}
          ${institution?.address ? `${institution?.eiin ? ' · ' : ''}${escapeHtml(institution.address)}` : ''}
        </div>
        <div class="rpt-doc-title">${escapeHtml(L(lang, titleBn, titleEn))}</div>
        <div class="rpt-doc-meta">
          <span>${escapeHtml(displayEntityName(exam, lang))}${yr ? ` (${escapeHtml(yr)})` : ''}</span>
          ${classLabel ? `<span> · ${escapeHtml(classLabel)}</span>` : ''}
          ${sectionLabel ? `<span> · ${escapeHtml(sectionLabel)}</span>` : ''}
          <span class="rpt-print-date"> · ${escapeHtml(printedAt)}</span>
        </div>
      </div>
    </header>
  `;
}

function renderReportSignFooter(institution, lang) {
  const sigSrc = isSafeImageDataUrl(institution?.signatureDataUrl) ? institution.signatureDataUrl : '';
  return `
    <footer class="res-ms-footer rpt-sign-footer">
      <div class="res-ms-sign-box">
        <div class="res-ms-sign-spacer"></div>
        <div class="res-ms-sign-line"></div>
        <span>${escapeHtml(L(lang, 'প্রস্তুতকারী', 'Prepared By'))}</span>
      </div>
      <div class="res-ms-sign-box">
        <div class="res-ms-sign-spacer"></div>
        <div class="res-ms-sign-line"></div>
        <span>${escapeHtml(L(lang, 'পরীক্ষা নিয়ন্ত্রক / শ্রেণি শিক্ষক', 'Exam Controller'))}</span>
      </div>
      <div class="res-ms-sign-box">
        ${sigSrc ? `<img src="${sigSrc}" alt="Signature" class="res-ms-sig-img" />` : '<div class="res-ms-sign-spacer"></div>'}
        <div class="res-ms-sign-line"></div>
        <span>${escapeHtml(L(lang, 'প্রধান শিক্ষকের স্বাক্ষর', 'Principal / Headteacher'))}</span>
      </div>
    </footer>
  `;
}

function renderTabulationView({ rows, examSubjects, meritEnabled, exam, ws, institution, sectionLabel, lang, numFmt, prefs }) {
  const orderedSubjects = [...examSubjects].sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));
  const hasHifzExcluded = orderedSubjects.some((s) => String(s.hifz ?? '').trim().toUpperCase() === 'NO');

  return `
    <section class="card rpt-sheet-card rpt-landscape-sheet">
      ${renderReportDocHeader({
        titleBn: 'ট্যাবুলেশন শিট (Tabulation Sheet)',
        titleEn: 'Tabulation Sheet',
        exam,
        ws,
        institution,
        sectionLabel,
        lang,
        prefs,
      })}

      <div class="table-wrap rpt-tab-wrap">
        <table class="data-table rpt-tab-table">
          <thead>
            <tr>
              <th class="col-center rpt-sticky-col rpt-col-roll">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
              <th class="rpt-sticky-col rpt-col-name">${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
              ${orderedSubjects.map((esub) => {
                const isEx = String(esub.hifz ?? '').trim().toUpperCase() === 'NO';
                return `
                  <th class="col-center rpt-col-sub ${isEx ? 'is-excluded-col' : ''}">
                    <div class="rpt-sub-head-name">${escapeHtml(esub.subjectName || esub.subjectCode || 'Sub')}</div>
                    <div class="rpt-sub-head-meta tabular-nums">${escapeHtml(formatNumber(esub.fullMarks || 100, numFmt))}${isEx ? ` · ${escapeHtml(L(lang, 'বাদ', 'Excl'))}` : ''}</div>
                  </th>
                `;
              }).join('')}
              <th class="col-num">${escapeHtml(L(lang, 'মোট', 'Total'))}</th>
              <th class="col-num">${escapeHtml(L(lang, 'গড়%', 'Avg%'))}</th>
              <th class="col-num">GPA</th>
              <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grd'))}</th>
              <th class="col-center">${escapeHtml(L(lang, 'অবস্থা', 'Stat'))}</th>
              ${meritEnabled ? `<th class="col-center">${escapeHtml(L(lang, 'মেধা', 'Rank'))}</th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td class="col-center tabular-nums rpt-sticky-col rpt-col-roll"><strong>${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</strong></td>
                <td class="rpt-sticky-col rpt-col-name">
                  <div class="rpt-stu-name">${escapeHtml(displayEntityName(r.student, lang))}</div>
                </td>
                ${orderedSubjects.map((esub) => {
                  const sr = r.subjects?.find((s) => s.examSubjectId === esub.id || (esub.subjectId && s.subjectId === esub.subjectId));
                  if (!sr || sr.status === 'pending') return '<td class="col-center text-muted">—</td>';
                  if (sr.status === 'absent') return `<td class="col-center rpt-cell-abs">${escapeHtml(L(lang, 'অনু.', 'Ab'))}</td>`;
                  if (sr.status === 'exempt') return `<td class="col-center text-muted">${escapeHtml(getNoMarkDisplayLabel(getState().prefs, lang))}</td>`;
                  const isFail = !sr.passed && !sr.excluded;
                  return `
                    <td class="col-center tabular-nums ${isFail ? 'rpt-cell-fail' : ''} ${sr.excluded ? 'is-excluded-col' : ''}">
                      <div class="rpt-cell-mark">${escapeHtml(formatNumber(sr.obtained, numFmt))}</div>
                      <div class="rpt-cell-grade">${escapeHtml(sr.grade)}</div>
                    </td>
                  `;
                }).join('')}
                <td class="col-num tabular-nums"><strong>${r.totalMarks !== null ? escapeHtml(formatNumber(r.totalMarks, numFmt)) : '—'}</strong></td>
                <td class="col-num tabular-nums">${r.average !== null ? `${escapeHtml(formatNumber(r.average, numFmt))}%` : '—'}</td>
                <td class="col-num tabular-nums"><strong>${r.gpa !== null ? escapeHtml(Number(r.gpa).toFixed(2)) : '—'}</strong></td>
                <td class="col-center"><span class="mk-grade-badge ${gradeBadgeClass(r.letterGrade, r.status)}">${escapeHtml(r.letterGrade)}</span></td>
                <td class="col-center"><span class="rpt-stat-tag is-${r.status}">${escapeHtml(statusLabel(r.status, lang))}</span></td>
                ${meritEnabled ? `
                  <td class="col-center tabular-nums">
                    ${r.meritEligible && r.meritRank !== null
                      ? `<span class="res-rank-badge ${r.meritRank <= 3 ? 'is-top3' : ''}">${escapeHtml(formatNumber(r.meritRank, numFmt))}</span>`
                      : `<span class="text-muted">${escapeHtml(r.meritDisplay ?? '-')}</span>`}
                  </td>
                ` : ''}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      ${hasHifzExcluded ? `
        <p class="res-ms-note">* ${escapeHtml(L(lang, '“বাদ” চিহ্নিত হিফজ (NO) বিষয় মোট নম্বর, গড়, GPA ও মেধাক্রমের গণনায় অন্তর্ভুক্ত নয়।', 'Subjects marked Excl. (Hifz NO) are excluded from totals, average, GPA, and merit rank.'))}</p>
      ` : ''}

      ${renderReportSignFooter(institution, lang)}
    </section>
  `;
}

function renderSubjectsAnalysisView({ subjectStats, exam, ws, institution, sectionLabel, lang, numFmt, prefs }) {
  return `
    <section class="card rpt-sheet-card">
      ${renderReportDocHeader({
        titleBn: 'বিষয়ভিত্তিক ফলাফল বিশ্লেষণ',
        titleEn: 'Subject-Wise Performance Analysis',
        exam,
        ws,
        institution,
        sectionLabel,
        lang,
        prefs,
      })}

      ${subjectStats.length === 0 ? `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই পরীক্ষায় কোনো বিষয় যুক্ত করা হয়নি', 'No subjects assigned to this exam'))}</div>
        </div>
      ` : `
        <div class="rpt-bar-list">
          ${subjectStats.map((s) => `
            <div class="rpt-bar-row">
              <div class="rpt-bar-head">
                <div class="rpt-bar-title">
                  <strong>${escapeHtml(s.name)}</strong>
                  ${s.code ? `<span class="sub-code-tag">${escapeHtml(s.code)}</span>` : ''}
                  ${s.excluded ? `<span class="mk-pill is-exempt">${escapeHtml(L(lang, 'হিফজ বাদ', 'Hifz Excl.'))}</span>` : ''}
                </div>
                <span class="rpt-bar-pct tabular-nums ${s.passRate >= 80 ? 'is-good' : s.passRate < 50 ? 'is-low' : ''}">
                  ${escapeHtml(formatNumber(s.passRate, numFmt))}% ${escapeHtml(L(lang, 'পাশ', 'Pass'))}
                </span>
              </div>
              <div class="rpt-bar-track" aria-hidden="true">
                <div class="rpt-bar-fill ${s.passRate >= 80 ? 'is-good' : s.passRate < 50 ? 'is-low' : ''}" style="width: ${Math.min(100, Math.max(0, s.passRate))}%;"></div>
              </div>
              <div class="rpt-bar-meta tabular-nums">
                <span>${escapeHtml(L(lang, 'অংশগ্রহণ', 'Appeared'))}: <strong>${escapeHtml(formatNumber(s.appeared, numFmt))}</strong></span>
                <span>${escapeHtml(L(lang, 'উত্তীর্ণ', 'Pass'))}: <strong>${escapeHtml(formatNumber(s.passed, numFmt))}</strong></span>
                <span>${escapeHtml(L(lang, 'ফেল', 'Fail'))}: <strong>${escapeHtml(formatNumber(s.failed, numFmt))}</strong></span>
                <span>${escapeHtml(L(lang, 'অনু', 'Abs'))}: <strong>${escapeHtml(formatNumber(s.absent, numFmt))}</strong></span>
                <span>${escapeHtml(L(lang, 'গড়', 'Avg'))}: <strong>${s.average !== null ? escapeHtml(formatNumber(s.average, numFmt)) : '—'}</strong></span>
                <span>${escapeHtml(L(lang, 'সর্বোচ্চ', 'High'))}: <strong>${s.highest !== null ? escapeHtml(formatNumber(s.highest, numFmt)) : '—'}</strong></span>
                <span>A+: <strong>${escapeHtml(formatNumber(s.aPlusCount, numFmt))}</strong></span>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="table-wrap rpt-sub-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'বিষয়', 'Subject'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'পূর্ণমান', 'Full'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'অংশগ্রহণ', 'Appeared'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'উত্তীর্ণ', 'Passed'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'ফেল', 'Failed'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'অনু.', 'Abs'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'পাশের হার', 'Pass %'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'গড়', 'Avg'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'সর্বোচ্চ', 'High'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'সর্বনিম্ন', 'Low'))}</th>
                <th class="col-num">A+</th>
              </tr>
            </thead>
            <tbody>
              ${subjectStats.map((s) => `
                <tr class="${s.excluded ? 'is-exempt-row' : ''}">
                  <td><strong>${escapeHtml(s.name)}</strong> ${s.excluded ? `<span class="mk-pill is-exempt">${escapeHtml(L(lang, 'বাদ', 'Excl'))}</span>` : ''}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.fullMarks, numFmt))}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.appeared, numFmt))}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.passed, numFmt))}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.failed, numFmt))}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.absent, numFmt))}</td>
                  <td class="col-num tabular-nums"><strong>${escapeHtml(formatNumber(s.passRate, numFmt))}%</strong></td>
                  <td class="col-num tabular-nums">${s.average !== null ? escapeHtml(formatNumber(s.average, numFmt)) : '—'}</td>
                  <td class="col-num tabular-nums">${s.highest !== null ? escapeHtml(formatNumber(s.highest, numFmt)) : '—'}</td>
                  <td class="col-num tabular-nums">${s.lowest !== null ? escapeHtml(formatNumber(s.lowest, numFmt)) : '—'}</td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(s.aPlusCount, numFmt))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}

      ${renderReportSignFooter(institution, lang)}
    </section>
  `;
}

function renderMeritReportView({ meritList, meritConfig, exam, ws, institution, sectionLabel, lang, numFmt, prefs }) {
  if (meritConfig.meritRankEnabled === false) {
    return `
      <section class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('award')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'মেধাক্রম রিপোর্ট বন্ধ রাখা হয়েছে', 'Merit List Report is Disabled'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'প্রতিষ্ঠান সেটিংস থেকে মেধাক্রম চালু করলে এখানে প্রিন্টযোগ্য মেধা তালিকা রিপোর্ট তৈরি হবে।', 'Enable merit ranking in Institution Settings to generate printable merit list reports.'))}</div>
          <button type="button" class="btn btn-primary" id="rpt-goto-merit">${escapeHtml(L(lang, 'মেধাক্রম সেটিংস', 'Merit Settings'))}</button>
        </div>
      </section>
    `;
  }

  return `
    <section class="card rpt-sheet-card">
      ${renderReportDocHeader({
        titleBn: 'অফিসিয়াল মেধা তালিকা (Merit List)',
        titleEn: 'Official Merit List Report',
        exam,
        ws,
        institution,
        sectionLabel,
        lang,
        prefs,
      })}

      <div class="res-rule-banner">
        <span>${icon('award', 'icon-sm')} <strong>${escapeHtml(ruleSummaryText(meritConfig, lang))}</strong></span>
        <span class="acad-subtext tabular-nums">${escapeHtml(L(lang, `মোট মেধাস্থান: ${formatNumber(meritList.length, numFmt)} জন`, `Ranked: ${meritList.length}`))}</span>
      </div>

      ${meritList.length === 0 ? `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'মেধাক্রমের জন্য উত্তীর্ণ শিক্ষার্থী পাওয়া যায়নি', 'No eligible passed students found'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="col-center" style="width:92px;">${escapeHtml(L(lang, 'মেধাক্রম', 'Rank'))}</th>
                <th class="col-center" style="width:72px;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম', 'Student Name'))}</th>
                <th>${escapeHtml(L(lang, 'আইডি', 'Code'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'মোট নম্বর', 'Total'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'গড় %', 'Avg %'))}</th>
                <th class="col-num">GPA</th>
                <th class="col-center">${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
              </tr>
            </thead>
            <tbody>
              ${meritList.map((r) => `
                <tr>
                  <td class="col-center tabular-nums"><span class="res-rank-badge ${r.meritRank <= 3 ? 'is-top3' : ''}">${escapeHtml(formatNumber(r.meritRank, numFmt))}</span></td>
                  <td class="col-center tabular-nums">${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))}</td>
                  <td><strong>${escapeHtml(displayEntityName(r.student, lang))}</strong></td>
                  <td class="acad-subtext tabular-nums">${escapeHtml(r.student?.studentCode || '—')}</td>
                  <td class="col-num tabular-nums"><strong>${escapeHtml(formatNumber(r.totalMarks, numFmt))}</strong> <span class="acad-subtext">/ ${escapeHtml(formatNumber(r.totalFull, numFmt))}</span></td>
                  <td class="col-num tabular-nums">${escapeHtml(formatNumber(r.average, numFmt))}%</td>
                  <td class="col-num tabular-nums"><strong>${escapeHtml(Number(r.gpa).toFixed(2))}</strong></td>
                  <td class="col-center"><span class="mk-grade-badge ${gradeBadgeClass(r.letterGrade, r.status)}">${escapeHtml(r.letterGrade)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}

      ${renderReportSignFooter(institution, lang)}
    </section>
  `;
}

function renderSummaryReportView({ sliceStats, sectionRows, gradingSystem, exam, ws, institution, sectionLabel, lang, numFmt, prefs }) {
  const denom = Math.max(1, sliceStats.totalStudents);
  const passPct = (sliceStats.passedCount / denom) * 100;
  const failPct = (sliceStats.failedCount / denom) * 100;
  const absPct = (sliceStats.absentCount / denom) * 100;
  const pendPct = (sliceStats.incompleteCount / denom) * 100;

  const scaleGrades = Array.isArray(gradingSystem?.scale) && gradingSystem.scale.length > 0
    ? Array.from(new Set(gradingSystem.scale.map((s) => s.grade)))
    : ['A+', 'A', 'A-', 'B', 'C', 'D', 'F'];

  const maxGradeCount = Math.max(1, ...scaleGrades.map((g) => sliceStats.gradeCounts[g] || 0));

  return `
    <section class="card rpt-sheet-card">
      ${renderReportDocHeader({
        titleBn: 'পরীক্ষার ফলাফল সারসংক্ষেপ',
        titleEn: 'Executive Result Summary',
        exam,
        ws,
        institution,
        sectionLabel,
        lang,
        prefs,
      })}

      <div class="rpt-kpi-row">
        <div class="rpt-sum-tile">
          <span>${escapeHtml(L(lang, 'মোট শিক্ষার্থী', 'Total Students'))}</span>
          <strong class="tabular-nums">${escapeHtml(formatNumber(sliceStats.totalStudents, numFmt))}</strong>
        </div>
        <div class="rpt-sum-tile is-good">
          <span>${escapeHtml(L(lang, 'উত্তীর্ণ / পাশের হার', 'Passed / Rate'))}</span>
          <strong class="tabular-nums">${escapeHtml(formatNumber(sliceStats.passedCount, numFmt))} (${escapeHtml(formatNumber(sliceStats.passRate, numFmt))}%)</strong>
        </div>
        <div class="rpt-sum-tile is-warn">
          <span>${escapeHtml(L(lang, 'অকৃতকার্য / অনুপস্থিত', 'Failed / Absent'))}</span>
          <strong class="tabular-nums">${escapeHtml(formatNumber(sliceStats.failedCount, numFmt))} / ${escapeHtml(formatNumber(sliceStats.absentCount, numFmt))}</strong>
        </div>
        <div class="rpt-sum-tile is-blue">
          <span>${escapeHtml(L(lang, 'A+ ও সর্বোচ্চ নম্বর', 'A+ & Highest'))}</span>
          <strong class="tabular-nums">${escapeHtml(formatNumber(sliceStats.aPlusCount, numFmt))} · ${escapeHtml(formatNumber(sliceStats.highestTotal, numFmt))}</strong>
        </div>
      </div>

      <div class="rpt-block">
        <h3 class="rpt-block-title">${escapeHtml(L(lang, 'উত্তীর্ণ বনাম অকৃতকার্য অনুপাত', 'Outcome Breakdown'))}</h3>
        <div class="rpt-stacked-bar" aria-label="Result breakdown">
          ${passPct > 0 ? `<div class="rpt-seg is-pass" style="width:${passPct.toFixed(1)}%"></div>` : ''}
          ${failPct > 0 ? `<div class="rpt-seg is-fail" style="width:${failPct.toFixed(1)}%"></div>` : ''}
          ${absPct > 0 ? `<div class="rpt-seg is-abs" style="width:${absPct.toFixed(1)}%"></div>` : ''}
          ${pendPct > 0 ? `<div class="rpt-seg is-pend" style="width:${pendPct.toFixed(1)}%"></div>` : ''}
        </div>
        <div class="rpt-legend tabular-nums">
          <span><i class="rpt-dot is-pass"></i>${escapeHtml(L(lang, 'উত্তীর্ণ', 'Passed'))}: ${escapeHtml(formatNumber(sliceStats.passedCount, numFmt))}</span>
          <span><i class="rpt-dot is-fail"></i>${escapeHtml(L(lang, 'অকৃতকার্য', 'Failed'))}: ${escapeHtml(formatNumber(sliceStats.failedCount, numFmt))}</span>
          <span><i class="rpt-dot is-abs"></i>${escapeHtml(L(lang, 'অনুপস্থিত', 'Absent'))}: ${escapeHtml(formatNumber(sliceStats.absentCount, numFmt))}</span>
          <span><i class="rpt-dot is-pend"></i>${escapeHtml(L(lang, 'অসম্পূর্ণ', 'Incomplete'))}: ${escapeHtml(formatNumber(sliceStats.incompleteCount, numFmt))}</span>
        </div>
      </div>

      <div class="rpt-block">
        <h3 class="rpt-block-title">${escapeHtml(L(lang, 'গ্রেডভিত্তিক শিক্ষার্থী সংখ্যা', 'Grade Distribution'))}</h3>
        <div class="rpt-grade-bars">
          ${scaleGrades.map((g) => {
            const count = sliceStats.gradeCounts[g] || 0;
            const pct = (count / maxGradeCount) * 100;
            return `
              <div class="rpt-gbar-row">
                <span class="rpt-gbar-label">${escapeHtml(g)}</span>
                <div class="rpt-bar-track"><div class="rpt-bar-fill ${g === 'F' ? 'is-low' : g === 'A+' ? 'is-good' : ''}" style="width:${pct.toFixed(1)}%"></div></div>
                <span class="rpt-gbar-val tabular-nums"><strong>${escapeHtml(formatNumber(count, numFmt))}</strong></span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${sectionRows.length > 1 || (sectionRows.length === 1 && sectionRows[0].sectionId) ? `
        <div class="rpt-block">
          <h3 class="rpt-block-title">${escapeHtml(L(lang, 'শাখাভিত্তিক তুলনামূলক চিত্র', 'Section Comparison'))}</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${escapeHtml(L(lang, 'শাখা', 'Section'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'শিক্ষার্থী', 'Students'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'উত্তীর্ণ', 'Passed'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'ফেল', 'Failed'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'অনু.', 'Abs'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'পাশের হার', 'Pass %'))}</th>
                  <th class="col-num">${escapeHtml(L(lang, 'গড় %', 'Avg %'))}</th>
                  <th class="col-num">A+</th>
                </tr>
              </thead>
              <tbody>
                ${sectionRows.map((sec) => `
                  <tr>
                    <td><strong>${escapeHtml(sec.name)}</strong></td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.totalStudents, numFmt))}</td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.passedCount, numFmt))}</td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.failedCount, numFmt))}</td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.absentCount, numFmt))}</td>
                    <td class="col-num tabular-nums"><strong>${escapeHtml(formatNumber(sec.passRate, numFmt))}%</strong></td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.averagePercent, numFmt))}%</td>
                    <td class="col-num tabular-nums">${escapeHtml(formatNumber(sec.aPlusCount, numFmt))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${renderReportSignFooter(institution, lang)}
    </section>
  `;
}

export async function renderReportsWorkspace(container, { reloadDb = true } = {}) {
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
  const cohortStudents = exam ? getCohortStudents(ws, exam) : [];

  // Always compute merit ranks across the full session/class/exam cohort
  const computed = exam
    ? computeExamResults({
        exam,
        examSubjects,
        students: cohortStudents,
        marks: ws.marks,
        gradingSystem,
        institution: state.institution,
      })
    : null;

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const cls = exam?.classId || filterClassId;
    return !cls || s.classId === cls;
  });

  const displayRows = computed ? filterReportRows(computed.rows, { sectionId: filterSectionId }) : [];
  const displayMerit = computed ? filterReportRows(computed.meritList, { sectionId: filterSectionId }) : [];
  const subjectStats = computed ? computeSubjectAnalysis({ examSubjects, rows: displayRows }) : [];
  const sectionRows = computed ? computeSectionSummary({ rows: computed.rows, sections: ws.sections, lang }) : [];
  const sliceStats = computed ? computeSliceStats(displayRows) : null;
  const meritEnabled = computed ? computed.meritConfig.meritRankEnabled !== false : true;
  const activeSectionLabel = filterSectionId ? sectionMap.get(filterSectionId) || '' : '';

  applyPrintOrientation(activeTab === 'tabulation' ? 'landscape' : 'portrait');

  const canExportCsv =
    Boolean(computed && displayRows.length > 0) &&
    activeTab !== 'summary' &&
    !(activeTab === 'merit' && !meritEnabled);

  const canPrint =
    Boolean(computed && displayRows.length > 0) &&
    !(activeTab === 'merit' && !meritEnabled);

  let bodyHtml = '';
  if (exam && computed && displayRows.length > 0) {
    if (activeTab === 'tabulation') {
      bodyHtml = renderTabulationView({
        rows: displayRows,
        examSubjects,
        meritEnabled,
        exam,
        ws,
        institution: state.institution,
        sectionLabel: activeSectionLabel,
        lang,
        numFmt,
        prefs,
      });
    } else if (activeTab === 'subjects') {
      bodyHtml = renderSubjectsAnalysisView({
        subjectStats,
        exam,
        ws,
        institution: state.institution,
        sectionLabel: activeSectionLabel,
        lang,
        numFmt,
        prefs,
      });
    } else if (activeTab === 'merit') {
      bodyHtml = renderMeritReportView({
        meritList: displayMerit,
        meritConfig: computed.meritConfig,
        exam,
        ws,
        institution: state.institution,
        sectionLabel: activeSectionLabel,
        lang,
        numFmt,
        prefs,
      });
    } else {
      bodyHtml = renderSummaryReportView({
        sliceStats,
        sectionRows,
        gradingSystem,
        exam,
        ws,
        institution: state.institution,
        sectionLabel: activeSectionLabel,
        lang,
        numFmt,
        prefs,
      });
    }
  }

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'রিপোর্ট ও ট্যাবুলেশন', 'Reports & Tabulation'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'A4 ল্যান্ডস্কেপ ট্যাবুলেশন শিট, বিষয়ভিত্তিক পাশের হার, মেধা তালিকা রিপোর্ট ও সারসংক্ষেপ প্রিন্ট/CSV এক্সপোর্ট।', 'A4 landscape tabulation sheets, subject analytics, merit reports, and executive summaries.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="rpt-csv-btn" ${canExportCsv ? '' : 'disabled'}>
            ${icon('download', 'icon-sm')}
            ${escapeHtml(L(lang, 'CSV এক্সপোর্ট', 'Export CSV'))}
          </button>
          <button type="button" class="btn btn-primary" id="rpt-print-btn" ${canPrint ? '' : 'disabled'}>
            ${icon('fileText', 'icon-sm')}
            ${escapeHtml(L(lang, 'প্রিন্ট / PDF', 'Print / PDF'))}
          </button>
        </div>
      </div>

      ${!exam ? `
        <div class="card no-print">
          <div class="empty-state">
            <div class="empty-state-icon">${icon('barChart')}</div>
            <div class="empty-state-title">${escapeHtml(L(lang, 'রিপোর্টের জন্য কোনো পরীক্ষা পাওয়া যায়নি', 'No examinations found'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'রিপোর্ট তৈরি করতে আগে পরীক্ষা তৈরি করুন, বিষয় যুক্ত করুন ও নম্বর এন্ট্রি করুন।', 'Create an exam and enter marks first to generate reports.'))}</div>
            <button type="button" class="btn btn-primary" id="rpt-goto-exams">${escapeHtml(L(lang, 'পরীক্ষা মেনুতে যান', 'Open Examinations'))}</button>
          </div>
        </div>
      ` : `
        <div class="card mk-selector-card no-print">
          <div class="res-tabs-bar rpt-tabs-bar" role="tablist">
            <button type="button" class="mk-mode-tab ${activeTab === 'tabulation' ? 'is-active' : ''}" data-rpt-tab="tabulation">
              ${icon('clipboardList', 'icon-sm')}
              ${escapeHtml(L(lang, 'ট্যাবুলেশন শিট', 'Tabulation'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'subjects' ? 'is-active' : ''}" data-rpt-tab="subjects">
              ${icon('barChart', 'icon-sm')}
              ${escapeHtml(L(lang, 'বিষয় বিশ্লেষণ', 'Subjects'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'merit' ? 'is-active' : ''}" data-rpt-tab="merit">
              ${icon('award', 'icon-sm')}
              ${escapeHtml(L(lang, 'মেধা তালিকা', 'Merit List'))}
            </button>
            <button type="button" class="mk-mode-tab ${activeTab === 'summary' ? 'is-active' : ''}" data-rpt-tab="summary">
              ${icon('layers', 'icon-sm')}
              ${escapeHtml(L(lang, 'সারসংক্ষেপ', 'Summary'))}
            </button>
          </div>

          <div class="mk-filter-grid">
            <div class="form-field">
              <label class="form-label" for="rpt-exam-sel">${escapeHtml(L(lang, 'পরীক্ষা নির্বাচন', 'Examination'))}</label>
              <select id="rpt-exam-sel" class="form-select">
                ${ws.exams.map((e) => {
                  const yr = yearMap.get(e.academicYearId) || '';
                  const cls = e.classId ? (classMap.get(e.classId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');
                  return `<option value="${escapeHtml(e.id)}" ${e.id === exam.id ? 'selected' : ''}>${escapeHtml(displayEntityName(e, lang))} (${escapeHtml(yr)} · ${escapeHtml(cls)})</option>`;
                }).join('')}
              </select>
            </div>
            ${!exam.classId && ws.classes.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="rpt-class-sel">${escapeHtml(L(lang, 'শ্রেণি ফিল্টার', 'Class Filter'))}</label>
                <select id="rpt-class-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শ্রেণি —', '— All Classes —'))}</option>
                  ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            ${sectionsForFilter.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="rpt-sec-sel">${escapeHtml(L(lang, 'শাখা ফিল্টার', 'Section Filter'))}</label>
                <select id="rpt-sec-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— All Sections —'))}</option>
                  ${sectionsForFilter.map((s) => `<option value="${escapeHtml(s.id)}" ${filterSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
          </div>

          <div class="mk-context-strip">
            <span class="mk-ctx-item">${icon('award', 'icon-sm')} <strong>${escapeHtml(displayEntityName(gradingSystem, lang))}</strong></span>
            <span class="mk-ctx-item">${icon('fileText', 'icon-sm')} ${escapeHtml(activeTab === 'tabulation' ? L(lang, 'প্রিন্ট লেআউট: A4 ল্যান্ডস্কেপ', 'Print Layout: A4 Landscape') : L(lang, 'প্রিন্ট লেআউট: A4 পোর্ট্রেট', 'Print Layout: A4 Portrait'))}</span>
          </div>
        </div>

        ${displayRows.length === 0 ? `
          <div class="card no-print">
            <div class="empty-state">
              <div class="empty-state-icon">${icon('edit')}</div>
              <div class="empty-state-title">${escapeHtml(L(lang, 'এই নির্বাচনের জন্য কোনো শিক্ষার্থীর তথ্য নেই', 'No student data found for this selection'))}</div>
              <div class="empty-state-desc">${escapeHtml(L(lang, 'প্রথমে শিক্ষার্থী ও পরীক্ষার নম্বর এন্ট্রি করুন।', 'Add students and enter exam marks first.'))}</div>
              <button type="button" class="btn btn-primary" id="rpt-goto-marks">${escapeHtml(L(lang, 'নম্বর এন্ট্রি করুন', 'Open Marks Entry'))}</button>
            </div>
          </div>
        ` : bodyHtml}
      `}
    </div>
  `;

  container.querySelector('#rpt-goto-exams')?.addEventListener('click', () => navigate('exams'));
  container.querySelector('#rpt-goto-marks')?.addEventListener('click', () => navigate('marks'));
  container.querySelector('#rpt-goto-merit')?.addEventListener('click', () => navigate('merit-ranking'));

  container.querySelector('#rpt-print-btn')?.addEventListener('click', () => {
    applyPrintOrientation(activeTab === 'tabulation' ? 'landscape' : 'portrait');
    window.print();
  });

  container.querySelector('#rpt-csv-btn')?.addEventListener('click', async () => {
    if (!exam || !computed || displayRows.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (activeTab === 'tabulation') {
      const csv = buildTabulationCsv({ examSubjects, rows: displayRows, meritRankEnabled: meritEnabled });
      downloadCsvFile(csv, `smart-edu-tabulation-${stamp}.csv`);
      await logActivity(ACTIVITY_TYPES.REPORT_EXPORTED, 'Exported tabulation sheet CSV report.', { report: 'tabulation', examId: exam.id });
      showToast(L(lang, 'ট্যাবুলেশন CSV ডাউনলোড হয়েছে।', 'Tabulation CSV exported.'), 'success');
    } else if (activeTab === 'subjects') {
      const csv = buildSubjectAnalysisCsv(subjectStats);
      downloadCsvFile(csv, `smart-edu-subject-analysis-${stamp}.csv`);
      await logActivity(ACTIVITY_TYPES.REPORT_EXPORTED, 'Exported subject analysis CSV report.', { report: 'subjects', examId: exam.id });
      showToast(L(lang, 'বিষয় বিশ্লেষণ CSV ডাউনলোড হয়েছে।', 'Subject analysis CSV exported.'), 'success');
    } else if (activeTab === 'merit' && meritEnabled) {
      const csv = buildMeritReportCsv(displayMerit, { meritRankEnabled: meritEnabled });
      downloadCsvFile(csv, `smart-edu-merit-report-${stamp}.csv`);
      await logActivity(ACTIVITY_TYPES.REPORT_EXPORTED, 'Exported merit list CSV report.', { report: 'merit', examId: exam.id });
      showToast(L(lang, 'মেধা তালিকা CSV ডাউনলোড হয়েছে।', 'Merit list CSV exported.'), 'success');
    }
  });

  container.querySelectorAll('[data-rpt-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-rpt-tab');
      renderReportsWorkspace(container, { reloadDb: false });
    });
  });

  container.querySelector('#rpt-exam-sel')?.addEventListener('change', (e) => {
    selectedExamId = e.target.value;
    filterClassId = '';
    filterSectionId = '';
    renderReportsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#rpt-class-sel')?.addEventListener('change', (e) => {
    filterClassId = e.target.value;
    filterSectionId = '';
    renderReportsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#rpt-sec-sel')?.addEventListener('change', (e) => {
    filterSectionId = e.target.value;
    renderReportsWorkspace(container, { reloadDb: false });
  });
}
