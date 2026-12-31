/**
 * Smart Edu — Documents Hub & Official A4 Academic Transcript UI
 * Renders an ornate double-framed Bangladesh Education Board style
 * A4 Academic Transcript with:
 *  - Dedicated full-page Customize screen (Institution/Centre/Registration OFF by default)
 *  - 4 refined certificate border color themes
 *  - Auto-fit responsive mobile preview + optional 100% zoom
 *  - Native A4 portrait print and real offline PDF download (html2canvas + jsPDF)
 *  - Clean roadmap list of upcoming document features
 */

import { db } from '../../core/database.js';
import { escapeHtml, isSafeImageDataUrl } from '../../core/security.js';
import { icon, formatNumber, showToast } from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState } from '../../state.js';
import { getNoMarkDisplayLabel } from '../../core/storage.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import { loadResultsWorkspace, computeExamResults } from '../results/results-service.js';
import { normalizeDigits } from '../results/merit-rank-engine.js';
import {
  PLANNED_DOCUMENT_MODULES,
  TRANSCRIPT_THEMES,
  DEFAULT_TRANSCRIPT_OPTS,
  normalizeTranscriptOpts,
  buildTranscriptModel,
  buildMarksheetFileName,
  formatTranscriptDate,
} from './documents-service.js';

const OPTS_STORAGE_KEY = 'smartedu_transcript_opts_v2';
const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

let selectedExamId = '';
let filterClassId = '';
let filterSectionId = '';
let selectedStudentId = '';
let studentSearch = '';
let activeView = 'preview'; // 'preview' | 'customize'
let previewZoomMode = 'fit'; // 'fit' | 'actual'
let isExportingPdf = false;
let cachedData = null;
let resizeBound = false;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function loadSavedOpts() {
  try {
    const raw = localStorage.getItem(OPTS_STORAGE_KEY);
    if (!raw) return normalizeTranscriptOpts(null);
    return normalizeTranscriptOpts(JSON.parse(raw));
  } catch {
    return normalizeTranscriptOpts(null);
  }
}

function saveOpts(opts) {
  try {
    localStorage.setItem(OPTS_STORAGE_KEY, JSON.stringify(opts));
  } catch {
    // ignore storage quota errors
  }
}

let transcriptOpts = loadSavedOpts();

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

function applyA4PortraitPrintOrientation() {
  let styleEl = document.getElementById('rpt-page-orient');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'rpt-page-orient';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = '@media print { @page { size: A4 portrait; margin: 0; } }';
}

function applyPreviewScale() {
  const stage = document.getElementById('doc-preview-stage');
  const scaler = document.getElementById('doc-a4-scaler');
  const sheet = document.getElementById('at-active-sheet');
  if (!stage || !scaler || !sheet) return;

  if (previewZoomMode === 'actual') {
    scaler.style.width = `${A4_WIDTH_PX}px`;
    scaler.style.height = 'auto';
    sheet.style.transform = 'none';
    return;
  }

  const availW = Math.max(260, stage.clientWidth - 20);
  const scale = Math.min(1, availW / A4_WIDTH_PX);
  const naturalH = sheet.offsetHeight || A4_HEIGHT_PX;
  sheet.style.transform = scale < 1 ? `scale(${scale})` : 'none';
  scaler.style.width = `${Math.round(A4_WIDTH_PX * scale)}px`;
  scaler.style.height = `${Math.round(naturalH * scale)}px`;
}

function bindPreviewResizeOnce() {
  if (resizeBound) return;
  resizeBound = true;
  window.addEventListener('resize', () => {
    if (activeView === 'preview') applyPreviewScale();
  });
}

/**
 * Generates pure HTML for the ornate double-framed A4 Academic Transcript.
 * Uses explicit hex theme vars so html2canvas renders faithfully regardless of dark mode.
 */
function renderAcademicTranscriptHtml({
  row,
  model,
  exam,
  ws,
  institution,
  meritEnabled,
  opts,
}) {
  const tLang = opts.transcriptLang === 'bn' ? 'bn' : 'en';
  const isBn = tLang === 'bn';
  const fmt = isBn ? 'bn' : 'en';
  const theme = TRANSCRIPT_THEMES[opts.theme] || TRANSCRIPT_THEMES.teal;

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, tLang)]));
  const secMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, tLang)]));

  const instDisplay = (isBn
    ? (institution?.nameBn || institution?.nameEn || institution?.name)
    : (institution?.nameEn || institution?.nameBn || institution?.name)) || 'Smart Edu Institution';
  const eiin = institution?.eiin ? String(institution.eiin).trim() : '';

  const topHeading = (opts.topHeading || '').trim() || instDisplay.toUpperCase();
  const subHeading = (opts.subHeading || '').trim() || (isBn ? 'বাংলাদেশ' : 'BANGLADESH');
  const examYear = yearMap.get(exam.academicYearId) || '';
  const examTitle = `${displayEntityName(exam, tLang)}${examYear ? ` — ${examYear}` : ''}`;

  const serialPrefix = eiin ? `${eiin}` : 'SE-100';
  const rollText = isBn ? formatNumber(row.roll, 'bn').replace(/,/g, '') : String(row.roll || '');
  const regText = row.student?.studentCode || row.roll || '—';

  const logoSrc = isSafeImageDataUrl(institution?.logoDataUrl) ? institution.logoDataUrl : './assets/icons/icon-96.png';
  const sigSrc = isSafeImageDataUrl(institution?.signatureDataUrl) ? institution.signatureDataUrl : '';

  const stuName = (isBn
    ? (row.student?.nameBn || row.student?.name || row.student?.nameEn)
    : (row.student?.nameEn || row.student?.name || row.student?.nameBn)) || '—';
  const fatherName = row.student?.fatherName || '—';
  const motherName = row.student?.motherName || '—';
  const className = classMap.get(row.student?.classId) || '';
  const sectionName = secMap.get(row.student?.sectionId) || '';
  const defaultCentre = [institution?.address, className && `${isBn ? 'শ্রেণি' : 'Class'}: ${className}`, sectionName].filter(Boolean).join(', ') || '—';
  const centreText = (opts.centreName || '').trim() || defaultCentre;
  const studentTypeText = (opts.studentType || '').trim() || (isBn ? 'নিয়মিত' : 'Regular');

  const lastPub = ws.results.find((r) => r.examId === exam.id && r.publishedAt)?.publishedAt || '';
  const pubDateRaw = (opts.pubDate || '').trim() || lastPub || new Date().toISOString();
  const pubDateText = opts.pubDate && !/^\d{4}-\d{2}-\d{2}/.test(opts.pubDate.trim())
    ? opts.pubDate.trim()
    : formatTranscriptDate(pubDateRaw, tLang);

  const showInstitution = Boolean(opts.showInstitution);
  const showCentre = Boolean(opts.showCentre);
  const showRegistration = Boolean(opts.showRegistration);
  const showSerial = opts.showSerial !== false;
  const showGradingScale = opts.showGradingScale !== false;
  const showMarks = Boolean(opts.showMarks);
  const showWatermark = opts.showWatermark !== false;
  const showMeritRow = meritEnabled && opts.showMerit !== false;

  const mainCount = model.mainSubjects.length;
  const totalBodyRows = mainCount + (model.hasAdditional ? 1 + model.additionalSubjects.length : 0) + model.excludedSubjects.length;
  const finalStatusPassed = row.status === 'passed';
  const finalStatusText = row.status === 'passed'
    ? (isBn ? 'উত্তীর্ণ' : 'PASSED')
    : row.status === 'absent'
      ? (isBn ? 'অনুপস্থিত' : 'ABSENT')
      : row.status === 'incomplete'
        ? (isBn ? 'অসম্পূর্ণ' : 'INCOMPLETE')
        : (isBn ? 'অকৃতকার্য' : 'FAILED');

  const labels = isBn
    ? {
        transcript: 'একাডেমিক ট্রান্সক্রিপ্ট',
        serial: 'ক্রমিক নং:',
        lg: 'লেটার গ্রেড',
        ci: 'ব্যাপ্তি',
        gp: 'জিপি',
        stuName: 'শিক্ষার্থীর নাম',
        father: 'পিতার নাম',
        mother: 'মাতার নাম',
        inst: 'প্রতিষ্ঠানের নাম',
        centre: 'কেন্দ্র / শ্রেণি',
        roll: 'রোল নম্বর',
        reg: 'রেজিস্ট্রেশন / আইডি',
        classSec: 'শ্রেণি / শাখা',
        type: 'শিক্ষার্থীর ধরন',
        merit: 'মেধাক্রম',
        result: 'ফলাফল',
        sl: 'ক্রমিক',
        subject: 'বিষয়ের নাম',
        marks: 'প্রাপ্ত নম্বর',
        letterGrade: 'লেটার\nগ্রেড',
        gradePoint: 'গ্রেড\nপয়েন্ট',
        gpaNoAdd: 'GPA\n(চতুর্থ বিষয়\nব্যতীত)',
        gpa: 'GPA',
        additional: 'ঐচ্ছিক বিষয় (Additional Subject):',
        gpAbove2: '২-এর অধিক GP',
        hifzNote: 'হিফজ / বাদ',
        pubDate: 'ফলাফল প্রকাশের তারিখ',
        signLeft: opts.signLeft || 'প্রস্তুতকারী',
        signMid: opts.signMid || 'যাচাইকারী',
        signRight: opts.signRight || 'পরীক্ষা নিয়ন্ত্রক / প্রধান শিক্ষক',
      }
    : {
        transcript: 'ACADEMIC TRANSCRIPT',
        serial: 'Serial No.',
        lg: 'Letter Grade',
        ci: 'Class Interval',
        gp: 'Grade Point',
        stuName: 'Name of Student',
        father: "Father's Name",
        mother: "Mother's Name",
        inst: 'Name of Institution',
        centre: 'Name of Centre',
        roll: 'Roll No.',
        reg: 'Registration No.',
        classSec: 'Class / Section',
        type: 'Type of Student',
        merit: 'Merit Position',
        result: 'Result',
        sl: 'Sl.\nNo.',
        subject: 'Name of Subjects',
        marks: 'Marks',
        letterGrade: 'Letter\nGrade',
        gradePoint: 'Grade\nPoint',
        gpaNoAdd: 'GPA\n(Without\nAdditional)',
        gpa: 'GPA',
        additional: 'Additional Subject:',
        gpAbove2: 'GP Above 2',
        hifzNote: 'Excluded',
        pubDate: 'Date of Publication of Results',
        signLeft: opts.signLeft || 'Written by',
        signMid: opts.signMid || 'Compared by',
        signRight: opts.signRight || 'Controller of Examinations',
      };

  const renderSubName = (s) => escapeHtml(isBn ? (s.nameBn || s.name || s.nameEn) : (s.nameEn || s.name || s.nameBn));
  const noMarkLabel = getNoMarkDisplayLabel(getState().prefs, isBn ? 'bn' : 'en');
  const colSpanSubHeader = 4 + (showMarks ? 1 : 0);
  const classSecValue = [className, sectionName].filter(Boolean).join(' · ');

  const themeVars = `--at-frame:${theme.frame};--at-frame-outer:${theme.frameOuter};--at-accent:${theme.accent};--at-soft:${theme.soft};--at-gold:${theme.gold};`;

  return `
    <div class="at-sheet" id="at-active-sheet" data-at-theme="${escapeHtml(theme.id)}" style="${themeVars}">
      <div class="at-outer-frame">
        <div class="at-inner-frame">
          <span class="at-corner at-tl" aria-hidden="true"></span>
          <span class="at-corner at-tr" aria-hidden="true"></span>
          <span class="at-corner at-bl" aria-hidden="true"></span>
          <span class="at-corner at-br" aria-hidden="true"></span>

          ${showWatermark ? `<img src="${logoSrc}" alt="" aria-hidden="true" class="at-watermark" />` : ''}

          <!-- Top Heading -->
          <header class="at-top-header">
            <div class="at-board-title">${escapeHtml(topHeading)}</div>
            <div class="at-country-title">${escapeHtml(subHeading)}</div>
            <div class="at-gold-divider" aria-hidden="true"></div>
            <div class="at-exam-pill">${escapeHtml(examTitle)}</div>
          </header>

          <!-- 3-Column Band: Serial | Emblem & Transcript | Grading Scale -->
          <div class="at-mid-band">
            <div class="at-serial-col">
              ${showSerial ? `
                <div class="at-serial-badge">
                  <span class="at-serial-label">${escapeHtml(labels.serial)}</span>
                  <strong class="at-serial-num">${escapeHtml(serialPrefix)}-${escapeHtml(rollText)}</strong>
                </div>
              ` : ''}
            </div>

            <div class="at-emblem-box">
              <div class="at-logo-ring">
                <img src="${logoSrc}" alt="${escapeHtml(instDisplay)}" class="at-logo-img" />
              </div>
              <div class="at-kicker">${escapeHtml(labels.transcript)}</div>
            </div>

            <div class="at-scale-wrap">
              ${showGradingScale ? `
                <table class="at-scale-table">
                  <thead>
                    <tr>
                      <th>${escapeHtml(labels.lg)}</th>
                      <th>${escapeHtml(labels.ci)}</th>
                      <th>${escapeHtml(labels.gp)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${model.gradingLegend.map((g) => `
                      <tr>
                        <td class="at-scale-grade">${escapeHtml(g.grade)}</td>
                        <td>${escapeHtml(g.interval)}</td>
                        <td>${escapeHtml(g.gp)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : ''}
            </div>
          </div>

          <!-- Student Metadata Block -->
          <section class="at-meta-card">
            <div class="at-meta-row">
              <span class="at-meta-label">${escapeHtml(labels.stuName)}</span>
              <span class="at-meta-colon">:</span>
              <span class="at-meta-val at-meta-name">${escapeHtml(stuName)}</span>
            </div>
            <div class="at-meta-row">
              <span class="at-meta-label">${escapeHtml(labels.father)}</span>
              <span class="at-meta-colon">:</span>
              <span class="at-meta-val">${escapeHtml(fatherName)}</span>
            </div>
            <div class="at-meta-row">
              <span class="at-meta-label">${escapeHtml(labels.mother)}</span>
              <span class="at-meta-colon">:</span>
              <span class="at-meta-val">${escapeHtml(motherName)}</span>
            </div>
            ${showInstitution ? `
              <div class="at-meta-row">
                <span class="at-meta-label">${escapeHtml(labels.inst)}</span>
                <span class="at-meta-colon">:</span>
                <span class="at-meta-val">${escapeHtml(instDisplay)}${eiin ? ` <span class="at-eiin-tag">[ EIIN: ${escapeHtml(eiin)} ]</span>` : ''}</span>
              </div>
            ` : ''}
            ${showCentre ? `
              <div class="at-meta-row">
                <span class="at-meta-label">${escapeHtml(labels.centre)}</span>
                <span class="at-meta-colon">:</span>
                <span class="at-meta-val">${escapeHtml(centreText)}</span>
              </div>
            ` : ''}
            <div class="at-meta-row at-meta-split">
              <div class="at-meta-pair">
                <span class="at-meta-label">${escapeHtml(labels.roll)}</span>
                <span class="at-meta-colon">:</span>
                <span class="at-meta-val"><strong>${escapeHtml(rollText)}</strong></span>
              </div>
              ${showRegistration ? `
                <div class="at-meta-pair at-meta-pair-right">
                  <span class="at-meta-label">${escapeHtml(labels.reg)}</span>
                  <span class="at-meta-colon">:</span>
                  <span class="at-meta-val"><strong>${escapeHtml(regText)}</strong></span>
                </div>
              ` : (classSecValue ? `
                <div class="at-meta-pair at-meta-pair-right">
                  <span class="at-meta-label">${escapeHtml(labels.classSec)}</span>
                  <span class="at-meta-colon">:</span>
                  <span class="at-meta-val"><strong>${escapeHtml(classSecValue)}</strong></span>
                </div>
              ` : '')}
            </div>
            <div class="at-meta-row at-meta-split at-meta-last">
              <div class="at-meta-pair">
                <span class="at-meta-label">${escapeHtml(labels.type)}</span>
                <span class="at-meta-colon">:</span>
                <span class="at-meta-val">${escapeHtml(studentTypeText)}</span>
              </div>
              <div class="at-meta-pair at-meta-pair-right">
                ${showMeritRow && row.meritEligible && row.meritRank !== null ? `
                  <span class="at-meta-label">${escapeHtml(labels.merit)}</span>
                  <span class="at-meta-colon">:</span>
                  <span class="at-meta-val"><strong>${escapeHtml(formatNumber(row.meritRank, fmt))}</strong></span>
                ` : `
                  <span class="at-meta-label">${escapeHtml(labels.result)}</span>
                  <span class="at-meta-colon">:</span>
                  <span class="at-meta-val ${finalStatusPassed ? 'is-pass-txt' : 'is-fail-txt'}"><strong>${escapeHtml(finalStatusText)}</strong></span>
                `}
              </div>
            </div>
          </section>

          <!-- Main Subject Grades Table -->
          <div class="at-table-section">
            <table class="at-grades-table">
              <thead>
                <tr>
                  <th class="at-th-sl">${escapeHtml(labels.sl).replace(/\n/g, '<br/>')}</th>
                  <th class="at-th-sub">${escapeHtml(labels.subject)}</th>
                  ${showMarks ? `<th class="at-th-num">${escapeHtml(labels.marks)}</th>` : ''}
                  <th class="at-th-lg">${escapeHtml(labels.letterGrade).replace(/\n/g, '<br/>')}</th>
                  <th class="at-th-gp">${escapeHtml(labels.gradePoint).replace(/\n/g, '<br/>')}</th>
                  ${model.hasAdditional ? `<th class="at-th-gpa-no">${escapeHtml(labels.gpaNoAdd).replace(/\n/g, '<br/>')}</th>` : ''}
                  <th class="at-th-gpa">${escapeHtml(labels.gpa)}</th>
                </tr>
              </thead>
              <tbody>
                ${model.mainSubjects.map((s, idx) => `
                  <tr class="${idx % 2 === 1 ? 'at-row-alt' : ''}">
                    <td class="at-td-center">${escapeHtml(isBn ? formatNumber(s.sl, 'bn') : String(s.sl))}</td>
                    <td class="at-td-sub">${renderSubName(s)}</td>
                    ${showMarks ? `<td class="at-td-center">${s.status === 'absent' ? (isBn ? 'অনু.' : 'Ab') : s.status === 'exempt' ? escapeHtml(noMarkLabel) : s.obtained !== null ? escapeHtml(`${formatNumber(s.obtained, fmt)}/${formatNumber(s.fullMarks, fmt)}`) : '—'}</td>` : ''}
                    <td class="at-td-center at-td-grade">${escapeHtml(s.status === 'exempt' ? noMarkLabel : s.status === 'absent' ? (isBn ? 'অনু.' : 'Ab') : (s.grade || '-'))}</td>
                    <td class="at-td-center">${s.status === 'exempt' ? '—' : escapeHtml(s.gpFormatted)}</td>
                    ${idx === 0 && model.hasAdditional ? `<td class="at-td-gpa-big" rowspan="${mainCount}">${escapeHtml(model.gpaWithoutAdditionalText)}</td>` : ''}
                    ${idx === 0 ? `<td class="at-td-gpa-big at-td-gpa-final" rowspan="${Math.max(1, totalBodyRows)}">
                      <div class="at-gpa-final-val">${escapeHtml(model.finalGpaText)}</div>
                      <div class="at-gpa-final-lbl">${escapeHtml(finalStatusText)}</div>
                    </td>` : ''}
                  </tr>
                `).join('')}

                ${model.hasAdditional ? `
                  <tr class="at-add-heading-row">
                    <td colspan="${colSpanSubHeader + 1}"><strong>${escapeHtml(labels.additional)}</strong></td>
                  </tr>
                  ${model.additionalSubjects.map((s, idx) => `
                    <tr>
                      <td class="at-td-center">${escapeHtml(isBn ? formatNumber(s.sl, 'bn') : String(s.sl))}</td>
                      <td class="at-td-sub">${renderSubName(s)}</td>
                      ${showMarks ? `<td class="at-td-center">${s.status === 'absent' ? (isBn ? 'অনু.' : 'Ab') : s.status === 'exempt' ? escapeHtml(noMarkLabel) : s.obtained !== null ? escapeHtml(`${formatNumber(s.obtained, fmt)}/${formatNumber(s.fullMarks, fmt)}`) : '—'}</td>` : ''}
                      <td class="at-td-center at-td-grade">${escapeHtml(s.status === 'exempt' ? noMarkLabel : s.status === 'absent' ? (isBn ? 'অনু.' : 'Ab') : (s.grade || '-'))}</td>
                      <td class="at-td-center">${s.status === 'exempt' ? '—' : escapeHtml(s.gpFormatted)}</td>
                      ${idx === 0 ? `
                        <td class="at-td-bonus" rowspan="${model.additionalSubjects.length}">
                          <div class="at-bonus-top">${escapeHtml(labels.gpAbove2)}</div>
                          <div class="at-bonus-val">${escapeHtml(model.additionalBonusText)}</div>
                        </td>
                      ` : ''}
                    </tr>
                  `).join('')}
                ` : ''}

                ${model.excludedSubjects.map((s) => `
                  <tr class="at-excl-row">
                    <td class="at-td-center">${escapeHtml(isBn ? formatNumber(s.sl, 'bn') : String(s.sl))}</td>
                    <td class="at-td-sub">${renderSubName(s)} <span class="at-excl-tag">(${escapeHtml(labels.hifzNote)})</span></td>
                    ${showMarks ? `<td class="at-td-center">${s.obtained !== null ? escapeHtml(`${formatNumber(s.obtained, fmt)}/${formatNumber(s.fullMarks, fmt)}`) : '—'}</td>` : ''}
                    <td class="at-td-center">${escapeHtml(s.grade || '-')}</td>
                    <td class="at-td-center">${escapeHtml(s.gpFormatted)}</td>
                    ${model.hasAdditional ? '<td class="at-td-center">—</td>' : ''}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          <!-- Footer: Date & 3 Signatures -->
          <footer class="at-footer">
            <div class="at-pub-date">
              <div class="at-pub-label">${escapeHtml(labels.pubDate)}</div>
              <div class="at-pub-val">${escapeHtml(pubDateText)}</div>
            </div>

            <div class="at-sign-grid">
              <div class="at-sign-col">
                <div class="at-sign-space"></div>
                <div class="at-sign-line"></div>
                <div class="at-sign-label">${escapeHtml(labels.signLeft)}</div>
              </div>
              <div class="at-sign-col">
                <div class="at-sign-space"></div>
                <div class="at-sign-line"></div>
                <div class="at-sign-label">${escapeHtml(labels.signMid)}</div>
              </div>
              <div class="at-sign-col">
                ${sigSrc ? `<img src="${sigSrc}" alt="Signature" class="at-sign-img" />` : '<div class="at-sign-space"></div>'}
                <div class="at-sign-line"></div>
                <div class="at-sign-label">${escapeHtml(labels.signRight)}</div>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  `;
}

/**
 * Generates and downloads a real A4 PDF file (210mm x 297mm) offline using html2canvas + jsPDF.
 */
async function exportSheetToPdf(sheetEl, fileName, lang) {
  if (!sheetEl) return;
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // continue if font check fails offline
    }
  }

  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${A4_WIDTH_PX}px;height:${A4_HEIGHT_PX}px;background:#FFFFFF;z-index:-1;overflow:hidden;`;
  const clone = sheetEl.cloneNode(true);
  clone.style.transform = 'none';
  clone.style.width = `${A4_WIDTH_PX}px`;
  clone.style.minHeight = `${A4_HEIGHT_PX}px`;
  clone.style.height = `${A4_HEIGHT_PX}px`;
  clone.style.margin = '0';
  clone.style.boxShadow = 'none';
  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    const canvas = await html2canvas(clone, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: '#FFFFFF',
      width: A4_WIDTH_PX,
      height: A4_HEIGHT_PX,
      windowWidth: A4_WIDTH_PX,
      windowHeight: A4_HEIGHT_PX,
      onclone: (clonedDoc) => {
        clonedDoc.documentElement.setAttribute('data-theme', 'light');
        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.body.style.background = '#FFFFFF';
      },
    });

    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pdf.addImage(imgData, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    pdf.save(fileName);
    showToast(L(lang, 'A4 মার্কশিট PDF সফলভাবে ডাউনলোড হয়েছে।', 'A4 marksheet PDF downloaded.'), 'success');
  } finally {
    host.remove();
  }
}

async function loadDocumentsData() {
  const [ws, masterSubjects] = await Promise.all([
    loadResultsWorkspace(),
    db.getAll('subjects'),
  ]);
  return { ws, masterSubjects };
}

function renderPlannedDocsSection(lang) {
  return `
    <section class="card no-print">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'বাকি ডকুমেন্ট ফিচারসমূহ (পরবর্তী ধাপের তালিকা)', 'Upcoming Document Features'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'এই মডিউলগুলো পরবর্তীতে ধাপে ধাপে যুক্ত করা হবে।', 'These document generators are queued for future updates.'))}</p>
        </div>
      </div>
      <div class="doc-planned-grid">
        ${PLANNED_DOCUMENT_MODULES.map((item) => `
          <div class="doc-planned-tile">
            <span class="doc-planned-icon">${icon(item.iconName, 'icon-sm')}</span>
            <div class="doc-planned-copy">
              <div class="doc-planned-title">${escapeHtml(L(lang, item.titleBn, item.titleEn))}</div>
              <div class="doc-planned-desc">${escapeHtml(L(lang, item.descBn, item.descEn))}</div>
            </div>
            <span class="doc-planned-tag">${escapeHtml(L(lang, 'তালিকাভুক্ত', 'Planned'))}</span>
          </div>
        `).join('')}
      </div>
    </section>
  `;
}

function renderCustomizePage(container, state, meritEnabled) {
  const lang = state.prefs.language;
  const draft = { ...transcriptOpts };

  const toggleRow = (key, titleBn, titleEn, descBn, descEn) => `
    <label class="doc-switch-row" for="cust-${key}">
      <div class="doc-switch-copy">
        <div class="doc-switch-title">${escapeHtml(L(lang, titleBn, titleEn))}</div>
        <div class="doc-switch-desc">${escapeHtml(L(lang, descBn, descEn))}</div>
      </div>
      <span class="doc-switch-wrap">
        <input type="checkbox" id="cust-${key}" class="doc-switch-input" data-cust-toggle="${key}" ${draft[key] ? 'checked' : ''} />
        <span class="doc-switch-track" aria-hidden="true"><span class="doc-switch-thumb"></span></span>
      </span>
    </label>
  `;

  container.innerHTML = `
    <div class="stack-md doc-customize-page">
      <div class="page-header no-print">
        <div class="page-header-text">
          <div class="doc-cust-breadcrumb">
            <button type="button" class="btn btn-outline btn-sm" id="doc-cust-back">
              ${icon('arrowLeft', 'icon-sm')}
              ${escapeHtml(L(lang, 'ট্রান্সক্রিপ্টে ফিরে যান', 'Back to Transcript'))}
            </button>
          </div>
          <h1 class="page-title">${escapeHtml(L(lang, 'ট্রান্সক্রিপ্ট কাস্টমাইজেশন', 'Transcript Customization'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'একাডেমিক ট্রান্সক্রিপ্টে কোন তথ্য দেখাতে চান, রঙের থিম, ভাষা ও স্বাক্ষর লেবেল এখান থেকে নির্ধারণ করুন। পরিবর্তনগুলো সংরক্ষণ করলে প্রিন্ট ও PDF উভয়ে প্রযোজ্য হবে।', 'Choose visible transcript fields, border color theme, language, and signature titles for both Print and PDF.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="doc-cust-reset">
            ${escapeHtml(L(lang, 'ডিফল্ট রিসেট', 'Reset Default'))}
          </button>
          <button type="button" class="btn btn-primary" id="doc-cust-save">
            ${icon('check', 'icon-sm')}
            ${escapeHtml(L(lang, 'সংরক্ষণ ও দেখুন', 'Save & Preview'))}
          </button>
        </div>
      </div>

      <!-- Visibility Toggles -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(L(lang, 'তথ্য প্রদর্শন (চালু / বন্ধ)', 'Field Visibility'))}</h2>
            <p class="card-desc">${escapeHtml(L(lang, 'প্রতিষ্ঠানের নাম, কেন্দ্র এবং রেজিস্ট্রেশন নম্বর ডিফল্টভাবে বন্ধ থাকে — প্রয়োজন হলে চালু করুন।', 'Name of Institute, Centre, and Registration No. are OFF by default — toggle ON when needed.'))}</p>
          </div>
        </div>
        <div class="doc-switch-grid">
          ${toggleRow('showInstitution', 'প্রতিষ্ঠানের নাম (Name of Institution)', 'Name of Institution', 'শিক্ষার্থীর তথ্যের তালিকায় প্রতিষ্ঠানের নাম ও EIIN দেখাবে।', 'Show institution name and EIIN in student details.')}
          ${toggleRow('showCentre', 'কেন্দ্রের নাম (Name of Centre)', 'Name of Centre', 'পরীক্ষার কেন্দ্র বা শ্রেণি/ঠিকানার তথ্য দেখাবে।', 'Show exam centre line in student details.')}
          ${toggleRow('showRegistration', 'রেজিস্ট্রেশন নম্বর (Registration No.)', 'Registration No.', 'রোল নম্বরের পাশে রেজিস্ট্রেশন/আইডি নম্বর দেখাবে।', 'Show Registration / ID number beside Roll No.')}
          ${toggleRow('showSerial', 'ক্রমিক নম্বর (Serial No.)', 'Serial No.', 'বাম পাশে ট্রান্সক্রিপ্টের ক্রমিক নম্বর দেখাবে।', 'Show serial number badge in header.')}
          ${toggleRow('showGradingScale', 'গ্রেডিং স্কেল টেবিল', 'Grading Scale Table', 'ডান পাশে গ্রেড ও নম্বরের ব্যাপ্তির টেবিল দেখাবে।', 'Show compact grade interval table on the right.')}
          ${toggleRow('showMarks', 'প্রাপ্ত নম্বর কলাম', 'Numeric Marks Column', 'বিষয়ের পাশে লিখিত/মোট প্রাপ্ত নম্বর দেখাবে।', 'Show obtained/full marks column next to subjects.')}
          ${meritEnabled ? toggleRow('showMerit', 'মেধাক্রম (Merit Position)', 'Merit Position', 'উত্তীর্ণ শিক্ষার্থীর মেধাক্রম দেখাবে।', 'Display merit position on the transcript.') : ''}
          ${toggleRow('showWatermark', 'জলছাপ লোগো (Watermark)', 'Watermark Emblem', 'নম্বর টেবিলের পেছনে প্রতিষ্ঠানের হালকা জলছাপ দেখাবে।', 'Show subtle institution crest watermark behind table.')}
        </div>
      </section>

      <!-- Border Theme Picker -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(L(lang, 'বর্ডার ডিজাইন থিম', 'Border Color Theme'))}</h2>
            <p class="card-desc">${escapeHtml(L(lang, 'ট্রান্সক্রিপ্টের ফ্রেম ও শিরোনামের জন্য পছন্দের রঙ নির্বাচন করুন।', 'Pick a refined border and heading palette for the certificate frame.'))}</p>
          </div>
        </div>
        <div class="doc-theme-grid">
          ${Object.values(TRANSCRIPT_THEMES).map((th) => `
            <button
              type="button"
              class="doc-theme-card ${draft.theme === th.id ? 'is-active' : ''}"
              data-cust-theme="${escapeHtml(th.id)}"
            >
              <span class="doc-theme-swatch" style="border-color:${th.frame};background:${th.soft};">
                <span class="doc-theme-dot" style="background:${th.accent};"></span>
                <span class="doc-theme-bar" style="background:${th.gold};"></span>
              </span>
              <span class="doc-theme-name">${escapeHtml(L(lang, th.labelBn, th.labelEn))}</span>
            </button>
          `).join('')}
        </div>
      </section>

      <!-- Language & Text Details -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(L(lang, 'ভাষা ও শিরোনাম তথ্য', 'Language & Headings'))}</h2>
            <p class="card-desc">${escapeHtml(L(lang, 'শীর্ষ শিরোনাম ফাঁকা রাখলে স্বয়ংক্রিয়ভাবে আপনার প্রতিষ্ঠানের নাম ব্যবহৃত হবে।', 'Leave Top Heading blank to automatically use your institution name.'))}</p>
          </div>
        </div>
        <div class="doc-opts-grid">
          <div class="form-field">
            <label class="form-label" for="cust-lang">${escapeHtml(L(lang, 'ট্রান্সক্রিপ্টের ভাষা', 'Transcript Language'))}</label>
            <select id="cust-lang" class="form-select">
              <option value="en" ${draft.transcriptLang === 'en' ? 'selected' : ''}>English (Board Format)</option>
              <option value="bn" ${draft.transcriptLang === 'bn' ? 'selected' : ''}>বাংলা (Bangla Format)</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-top">${escapeHtml(L(lang, 'শীর্ষ শিরোনাম', 'Top Heading'))}</label>
            <input id="cust-top" class="form-input" type="text" value="${escapeHtml(draft.topHeading)}" placeholder="${escapeHtml(state.institution?.nameEn || state.institution?.nameBn || 'Institution Name')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-sub">${escapeHtml(L(lang, 'উপ-শিরোনাম', 'Sub Heading'))}</label>
            <input id="cust-sub" class="form-input" type="text" value="${escapeHtml(draft.subHeading)}" placeholder="BANGLADESH" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-centre">${escapeHtml(L(lang, 'কেন্দ্রের নাম (কেন্দ্র চালু থাকলে)', 'Centre Name (when ON)'))}</label>
            <input id="cust-centre" class="form-input" type="text" value="${escapeHtml(draft.centreName)}" placeholder="${escapeHtml(state.institution?.address || 'Centre Name')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-type">${escapeHtml(L(lang, 'শিক্ষার্থীর ধরন', 'Type of Student'))}</label>
            <input id="cust-type" class="form-input" type="text" value="${escapeHtml(draft.studentType)}" placeholder="Regular" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-pub">${escapeHtml(L(lang, 'ফলাফল প্রকাশের তারিখ', 'Publication Date'))}</label>
            <input id="cust-pub" class="form-input" type="text" value="${escapeHtml(draft.pubDate)}" placeholder="7 November 2026." />
          </div>
        </div>
      </section>

      <!-- Signature Labels -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(L(lang, 'স্বাক্ষর লেবেল', 'Signature Labels'))}</h2>
            <p class="card-desc">${escapeHtml(L(lang, 'নিচের ৩টি স্বাক্ষরের শিরোনাম পরিবর্তন করুন।', 'Customize the three footer signature lines.'))}</p>
          </div>
        </div>
        <div class="doc-opts-grid">
          <div class="form-field">
            <label class="form-label" for="cust-s1">${escapeHtml(L(lang, 'বাম স্বাক্ষর', 'Left Signature'))}</label>
            <input id="cust-s1" class="form-input" type="text" value="${escapeHtml(draft.signLeft)}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-s2">${escapeHtml(L(lang, 'মাঝের স্বাক্ষর', 'Middle Signature'))}</label>
            <input id="cust-s2" class="form-input" type="text" value="${escapeHtml(draft.signMid)}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cust-s3">${escapeHtml(L(lang, 'ডান স্বাক্ষর', 'Right Signature'))}</label>
            <input id="cust-s3" class="form-input" type="text" value="${escapeHtml(draft.signRight)}" />
          </div>
        </div>
      </section>

      <div class="doc-cust-footer-bar">
        <button type="button" class="btn btn-outline" id="doc-cust-back-btm">
          ${icon('arrowLeft', 'icon-sm')}
          ${escapeHtml(L(lang, 'বাতিল / ফিরে যান', 'Cancel & Back'))}
        </button>
        <button type="button" class="btn btn-primary" id="doc-cust-save-btm">
          ${icon('check', 'icon-sm')}
          ${escapeHtml(L(lang, 'সংরক্ষণ করে ট্রান্সক্রিপ্ট দেখুন', 'Save & Open Transcript'))}
        </button>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-cust-toggle]').forEach((el) => {
    el.addEventListener('change', () => {
      draft[el.getAttribute('data-cust-toggle')] = el.checked;
    });
  });

  container.querySelectorAll('[data-cust-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.theme = btn.getAttribute('data-cust-theme');
      container.querySelectorAll('[data-cust-theme]').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
    });
  });

  const bindText = (id, key) => {
    const el = container.querySelector(id);
    if (!el) return;
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      draft[key] = el.value;
    });
  };
  bindText('#cust-lang', 'transcriptLang');
  bindText('#cust-top', 'topHeading');
  bindText('#cust-sub', 'subHeading');
  bindText('#cust-centre', 'centreName');
  bindText('#cust-type', 'studentType');
  bindText('#cust-pub', 'pubDate');
  bindText('#cust-s1', 'signLeft');
  bindText('#cust-s2', 'signMid');
  bindText('#cust-s3', 'signRight');

  const goBack = () => {
    activeView = 'preview';
    renderDocumentsWorkspace(container, { reloadDb: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const commitSave = () => {
    transcriptOpts = normalizeTranscriptOpts(draft);
    saveOpts(transcriptOpts);
    showToast(L(lang, 'ট্রান্সক্রিপ্ট সেটিংস সংরক্ষিত হয়েছে।', 'Transcript settings saved.'), 'success');
    activeView = 'preview';
    renderDocumentsWorkspace(container, { reloadDb: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  container.querySelector('#doc-cust-back')?.addEventListener('click', goBack);
  container.querySelector('#doc-cust-back-btm')?.addEventListener('click', goBack);
  container.querySelector('#doc-cust-save')?.addEventListener('click', commitSave);
  container.querySelector('#doc-cust-save-btm')?.addEventListener('click', commitSave);
  container.querySelector('#doc-cust-reset')?.addEventListener('click', () => {
    transcriptOpts = normalizeTranscriptOpts(DEFAULT_TRANSCRIPT_OPTS);
    saveOpts(transcriptOpts);
    showToast(L(lang, 'ডিফল্ট সেটিংসে রিসেট করা হয়েছে।', 'Reset to default settings.'), 'info');
    renderCustomizePage(container, state, meritEnabled);
  });
}

export async function renderDocumentsWorkspace(container, { reloadDb = true } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;

  if (reloadDb || !cachedData) {
    cachedData = await loadDocumentsData();
  }
  const { ws, masterSubjects } = cachedData;
  const exam = getSelectedExam(ws);
  const examSubjects = exam ? ws.examSubjects.filter((m) => m.examId === exam.id) : [];
  const gradingSystem = exam ? getExamGradingSystem(ws, exam) : null;
  const cohortStudents = exam ? getCohortStudents(ws, exam) : [];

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

  const meritEnabled = computed ? computed.meritConfig.meritRankEnabled !== false : true;

  if (activeView === 'customize') {
    renderCustomizePage(container, state, meritEnabled);
    return;
  }

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const cls = exam?.classId || filterClassId;
    return !cls || s.classId === cls;
  });

  const qNorm = normalizeDigits(studentSearch).trim().toLowerCase();
  const selectableRows = computed
    ? computed.rows.filter((r) => {
        if (filterSectionId && r.student?.sectionId !== filterSectionId) return false;
        if (qNorm) {
          const rollNorm = normalizeDigits(r.roll).toLowerCase();
          const nameHay = `${r.student?.nameBn || ''} ${r.student?.nameEn || ''} ${r.student?.name || ''} ${r.student?.studentCode || ''}`.toLowerCase();
          if (!rollNorm.includes(qNorm) && !nameHay.includes(qNorm)) return false;
        }
        return true;
      })
    : [];

  let activeIdx = selectableRows.findIndex((r) => r.studentId === selectedStudentId);
  if (activeIdx === -1 && selectableRows.length > 0) {
    activeIdx = 0;
    selectedStudentId = selectableRows[0].studentId;
  }
  const activeRow = activeIdx >= 0 ? selectableRows[activeIdx] : null;
  const model = activeRow
    ? buildTranscriptModel({ row: activeRow, examSubjects, masterSubjects, gradingSystem })
    : null;

  applyA4PortraitPrintOrientation();
  bindPreviewResizeOnce();

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'ডকুমেন্ট ও শিক্ষার্থীর মার্কশিট', 'Documents & Student Marksheet'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'বোর্ড স্ট্যান্ডার্ড A4 একাডেমিক ট্রান্সক্রিপ্ট তৈরি, সরাসরি প্রিন্ট এবং PDF ডাউনলোড করুন।', 'Generate official A4 Academic Transcripts with instant print and offline PDF download.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="doc-open-customize">
            ${icon('settings', 'icon-sm')}
            ${escapeHtml(L(lang, 'কাস্টমাইজ', 'Customize'))}
          </button>
          <button type="button" class="btn btn-outline" id="doc-print-btn" ${activeRow ? '' : 'disabled'}>
            ${icon('fileText', 'icon-sm')}
            ${escapeHtml(L(lang, 'প্রিন্ট (A4)', 'Print (A4)'))}
          </button>
          <button type="button" class="btn btn-primary" id="doc-pdf-btn" ${activeRow && !isExportingPdf ? '' : 'disabled'}>
            ${icon('download', 'icon-sm')}
            ${escapeHtml(isExportingPdf ? L(lang, 'PDF তৈরি হচ্ছে...', 'Generating PDF...') : L(lang, 'PDF ডাউনলোড', 'Download PDF'))}
          </button>
        </div>
      </div>

      ${!exam ? `
        <div class="card no-print">
          <div class="empty-state">
            <div class="empty-state-icon">${icon('fileText')}</div>
            <div class="empty-state-title">${escapeHtml(L(lang, 'মার্কশিট তৈরির জন্য কোনো পরীক্ষা নেই', 'No examinations found'))}</div>
            <div class="empty-state-desc">${escapeHtml(L(lang, 'আগে পরীক্ষা তৈরি করুন এবং শিক্ষার্থীদের নম্বর এন্ট্রি করুন।', 'Create an exam and enter marks first to generate transcripts.'))}</div>
            <button type="button" class="btn btn-primary" id="doc-goto-exams">${escapeHtml(L(lang, 'পরীক্ষা মেনুতে যান', 'Open Examinations'))}</button>
          </div>
        </div>
      ` : `
        <section class="card mk-selector-card no-print">
          <div class="mk-filter-grid">
            <div class="form-field">
              <label class="form-label" for="doc-exam-sel">${escapeHtml(L(lang, 'পরীক্ষা নির্বাচন', 'Examination'))}</label>
              <select id="doc-exam-sel" class="form-select">
                ${ws.exams.map((e) => {
                  const yr = yearMap.get(e.academicYearId) || '';
                  const cls = e.classId ? (classMap.get(e.classId) || '') : L(lang, 'সকল শ্রেণি', 'All Classes');
                  return `<option value="${escapeHtml(e.id)}" ${e.id === exam.id ? 'selected' : ''}>${escapeHtml(displayEntityName(e, lang))} (${escapeHtml(yr)} · ${escapeHtml(cls)})</option>`;
                }).join('')}
              </select>
            </div>
            ${!exam.classId && ws.classes.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="doc-class-sel">${escapeHtml(L(lang, 'শ্রেণি', 'Class'))}</label>
                <select id="doc-class-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শ্রেণি —', '— All Classes —'))}</option>
                  ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            ${sectionsForFilter.length > 0 ? `
              <div class="form-field">
                <label class="form-label" for="doc-sec-sel">${escapeHtml(L(lang, 'শাখা', 'Section'))}</label>
                <select id="doc-sec-sel" class="form-select">
                  <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— All Sections —'))}</option>
                  ${sectionsForFilter.map((s) => `<option value="${escapeHtml(s.id)}" ${filterSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            <div class="form-field">
              <label class="form-label" for="doc-stu-search">${escapeHtml(L(lang, 'রোল বা নাম খুঁজুন', 'Search Roll / Name'))}</label>
              <input id="doc-stu-search" class="form-input" type="search" value="${escapeHtml(studentSearch)}" placeholder="${escapeHtml(L(lang, 'যেমন: 1 বা ১', 'e.g. Roll or name'))}" />
            </div>
          </div>

          ${selectableRows.length > 0 ? `
            <div class="doc-stu-nav-bar">
              <div class="form-field" style="flex:1;min-width:220px;">
                <label class="form-label" for="doc-stu-sel">${escapeHtml(L(lang, 'শিক্ষার্থী নির্বাচন করুন', 'Select Student'))}</label>
                <select id="doc-stu-sel" class="form-select">
                  ${selectableRows.map((r) => `
                    <option value="${escapeHtml(r.studentId)}" ${r.studentId === selectedStudentId ? 'selected' : ''}>
                      ${escapeHtml(L(lang, 'রোল', 'Roll'))} ${escapeHtml(formatNumber(r.roll, numFmt).replace(/,/g, ''))} — ${escapeHtml(displayEntityName(r.student, lang))} (${escapeHtml(r.letterGrade)})
                    </option>
                  `).join('')}
                </select>
              </div>
              <div class="doc-prev-next">
                <button type="button" class="btn btn-outline btn-sm" id="doc-prev-stu" ${activeIdx <= 0 ? 'disabled' : ''}>
                  ${icon('arrowLeft', 'icon-sm')} ${escapeHtml(L(lang, 'পূর্ববর্তী', 'Prev'))}
                </button>
                <span class="doc-counter tabular-nums">${escapeHtml(formatNumber(activeIdx + 1, numFmt))} / ${escapeHtml(formatNumber(selectableRows.length, numFmt))}</span>
                <button type="button" class="btn btn-outline btn-sm" id="doc-next-stu" ${activeIdx >= selectableRows.length - 1 ? 'disabled' : ''}>
                  ${escapeHtml(L(lang, 'পরবর্তী', 'Next'))} ${icon('arrowRight', 'icon-sm')}
                </button>
              </div>
            </div>
          ` : ''}
        </section>

        ${!activeRow || !model ? `
          <div class="card no-print">
            <div class="empty-state">
              <div class="empty-state-icon">${icon('users')}</div>
              <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো শিক্ষার্থী বা ফলাফল পাওয়া যায়নি', 'No matching student found'))}</div>
              <div class="empty-state-desc">${escapeHtml(L(lang, 'শিক্ষার্থী যুক্ত করে নম্বর এন্ট্রি করুন অথবা অনুসন্ধান ফিল্টার পরিবর্তন করুন।', 'Add students and marks or adjust filters.'))}</div>
              <button type="button" class="btn btn-primary" id="doc-goto-marks">${escapeHtml(L(lang, 'নম্বর এন্ট্রি করুন', 'Open Marks Entry'))}</button>
            </div>
          </div>
        ` : `
          <div class="doc-preview-bar no-print">
            <span class="doc-preview-label">${escapeHtml(L(lang, 'A4 প্রিভিউ', 'A4 Preview'))} · ${escapeHtml(L(lang, (TRANSCRIPT_THEMES[transcriptOpts.theme] || TRANSCRIPT_THEMES.teal).labelBn, (TRANSCRIPT_THEMES[transcriptOpts.theme] || TRANSCRIPT_THEMES.teal).labelEn))}</span>
            <button type="button" class="btn btn-outline btn-sm" id="doc-zoom-toggle">
              ${escapeHtml(previewZoomMode === 'fit' ? L(lang, '১০০% জুম', '100% Zoom') : L(lang, 'স্ক্রিনে ফিট করুন', 'Fit Screen'))}
            </button>
          </div>
          <section class="doc-preview-stage ${previewZoomMode === 'actual' ? 'is-actual' : ''}" id="doc-preview-stage" aria-label="A4 Academic Transcript Preview">
            <div class="doc-a4-scaler" id="doc-a4-scaler">
              ${renderAcademicTranscriptHtml({
                row: activeRow,
                model,
                exam,
                ws,
                institution: state.institution,
                meritEnabled,
                opts: transcriptOpts,
              })}
            </div>
          </section>
        `}
      `}

      ${renderPlannedDocsSection(lang)}
    </div>
  `;

  if (activeRow && model) {
    requestAnimationFrame(applyPreviewScale);
  }

  container.querySelector('#doc-goto-exams')?.addEventListener('click', () => navigate('exams'));
  container.querySelector('#doc-goto-marks')?.addEventListener('click', () => navigate('marks'));

  container.querySelector('#doc-open-customize')?.addEventListener('click', () => {
    activeView = 'customize';
    renderDocumentsWorkspace(container, { reloadDb: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  container.querySelector('#doc-zoom-toggle')?.addEventListener('click', () => {
    previewZoomMode = previewZoomMode === 'fit' ? 'actual' : 'fit';
    renderDocumentsWorkspace(container, { reloadDb: false });
  });

  container.querySelector('#doc-exam-sel')?.addEventListener('change', (e) => {
    selectedExamId = e.target.value;
    filterClassId = '';
    filterSectionId = '';
    selectedStudentId = '';
    renderDocumentsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#doc-class-sel')?.addEventListener('change', (e) => {
    filterClassId = e.target.value;
    filterSectionId = '';
    selectedStudentId = '';
    renderDocumentsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#doc-sec-sel')?.addEventListener('change', (e) => {
    filterSectionId = e.target.value;
    selectedStudentId = '';
    renderDocumentsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#doc-stu-sel')?.addEventListener('change', (e) => {
    selectedStudentId = e.target.value;
    renderDocumentsWorkspace(container, { reloadDb: false });
  });
  container.querySelector('#doc-stu-search')?.addEventListener('input', (e) => {
    studentSearch = e.target.value;
    renderDocumentsWorkspace(container, { reloadDb: false });
    const next = container.querySelector('#doc-stu-search');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });
  container.querySelector('#doc-prev-stu')?.addEventListener('click', () => {
    if (activeIdx > 0) {
      selectedStudentId = selectableRows[activeIdx - 1].studentId;
      renderDocumentsWorkspace(container, { reloadDb: false });
    }
  });
  container.querySelector('#doc-next-stu')?.addEventListener('click', () => {
    if (activeIdx < selectableRows.length - 1) {
      selectedStudentId = selectableRows[activeIdx + 1].studentId;
      renderDocumentsWorkspace(container, { reloadDb: false });
    }
  });

  container.querySelector('#doc-print-btn')?.addEventListener('click', () => {
    applyA4PortraitPrintOrientation();
    window.print();
  });

  container.querySelector('#doc-pdf-btn')?.addEventListener('click', async () => {
    if (!activeRow || isExportingPdf) return;
    const sheetEl = container.querySelector('#at-active-sheet');
    if (!sheetEl) return;
    isExportingPdf = true;
    const btn = container.querySelector('#doc-pdf-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = L(lang, 'PDF তৈরি হচ্ছে...', 'Generating PDF...');
    }
    try {
      const fileName = buildMarksheetFileName({
        roll: activeRow.roll,
        studentName: activeRow.student?.nameEn || activeRow.student?.nameBn || '',
        examName: exam.nameEn || exam.nameBn || '',
      });
      await exportSheetToPdf(sheetEl, fileName, lang);
    } catch (err) {
      console.error('PDF export failed:', err);
      showToast(L(lang, 'PDF তৈরি করা যায়নি। প্রিন্ট থেকে Save as PDF চেষ্টা করুন।', 'Could not generate PDF. Try Print → Save as PDF.'), 'danger');
    } finally {
      isExportingPdf = false;
      renderDocumentsWorkspace(container, { reloadDb: false });
    }
  });
}
