/**
 * Smart Edu — Documents Hub & Official A4 Academic Transcript UI
 * Renders an authentic double-framed Bangladesh Education Board style
 * A4 Academic Transcript with live preview, native A4 print, and
 * real offline PDF download (html2canvas + jsPDF), plus a clean list
 * of remaining document features queued for upcoming updates.
 */

import { db } from '../../core/database.js';
import { escapeHtml, isSafeImageDataUrl } from '../../core/security.js';
import { icon, formatNumber, showToast } from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState } from '../../state.js';
import { STANDARD_GRADING_ID } from '../grading/grading-service.js';
import { loadResultsWorkspace, computeExamResults } from '../results/results-service.js';
import { normalizeDigits } from '../results/merit-rank-engine.js';
import {
  PLANNED_DOCUMENT_MODULES,
  buildTranscriptModel,
  buildMarksheetFileName,
  formatTranscriptDate,
} from './documents-service.js';

const OPTS_STORAGE_KEY = 'smartedu_transcript_opts_v1';

let selectedExamId = '';
let filterClassId = '';
let filterSectionId = '';
let selectedStudentId = '';
let studentSearch = '';
let optsOpen = false;
let isExportingPdf = false;
let cachedData = null;

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function loadSavedOpts() {
  const defaults = {
    transcriptLang: 'en', // 'en' | 'bn' — English default matches reference image
    topHeading: '',
    subHeading: 'BANGLADESH',
    centreName: '',
    studentType: 'Regular',
    pubDate: '',
    showMarks: false,
    showMerit: true,
    signLeft: 'Written by',
    signMid: 'Compared by',
    signRight: 'Controller of Examinations',
  };
  try {
    const raw = localStorage.getItem(OPTS_STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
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

/**
 * Generates pure HTML for the A4 Academic Transcript matching the reference image.
 * Uses explicit hex colors via .at-* classes so html2canvas renders accurately in any theme.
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

  const showMarks = Boolean(opts.showMarks);
  const showMeritRow = meritEnabled && opts.showMerit !== false;

  const mainCount = model.mainSubjects.length;
  const totalBodyRows = mainCount + (model.hasAdditional ? 1 + model.additionalSubjects.length : 0) + model.excludedSubjects.length;

  const labels = isBn
    ? {
        transcript: 'একাডেমিক ট্রান্সক্রিপ্ট',
        serial: 'ক্রমিক নং:',
        lg: 'লেটার গ্রেড',
        ci: 'নম্বরের ব্যাপ্তি',
        gp: 'গ্রেড পয়েন্ট',
        stuName: 'শিক্ষার্থীর নাম',
        father: 'পিতার নাম',
        mother: 'মাতার নাম',
        inst: 'প্রতিষ্ঠানের নাম',
        centre: 'কেন্দ্র / শ্রেণি',
        roll: 'রোল নম্বর',
        reg: 'রেজিস্ট্রেশন / আইডি',
        type: 'শিক্ষার্থীর ধরন',
        merit: 'মেধাক্রম',
        sl: 'ক্রমিক\nনং',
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
        reg: 'Registration No. :',
        type: 'Type of Student',
        merit: 'Merit Position',
        sl: 'Sl.\nNo.',
        subject: 'Name of Subjects',
        marks: 'Marks',
        letterGrade: 'Letter\nGrade',
        gradePoint: 'Grade\nPoint',
        gpaNoAdd: 'GPA\n(Without\nadditional\nSubject)',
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
  const colSpanSubHeader = 4 + (showMarks ? 1 : 0);

  return `
    <div class="at-sheet" id="at-active-sheet">
      <div class="at-inner-frame">
        <!-- Top Board / Institution Heading -->
        <header class="at-top-header">
          <div class="at-board-title">${escapeHtml(topHeading)}</div>
          <div class="at-country-title">${escapeHtml(subHeading)}</div>
          <div class="at-exam-title">${escapeHtml(examTitle)}</div>
        </header>

        <!-- 3-Column Band: Serial | Logo & Transcript | Grading Scale Table -->
        <div class="at-mid-band">
          <div class="at-serial-box">
            <span>${escapeHtml(labels.serial)}</span>
            <span>${escapeHtml(serialPrefix)}</span>
            <strong>${escapeHtml(rollText)}</strong>
          </div>

          <div class="at-emblem-box">
            <img src="${logoSrc}" alt="${escapeHtml(instDisplay)}" class="at-logo-img" />
            <div class="at-kicker">${escapeHtml(labels.transcript)}</div>
          </div>

          <div class="at-scale-wrap">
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
                    <td>${escapeHtml(g.grade)}</td>
                    <td>${escapeHtml(g.interval)}</td>
                    <td>${escapeHtml(g.gp)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Student Metadata Key-Value Block -->
        <section class="at-meta-table">
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.stuName)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(stuName)}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.father)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(fatherName)}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.mother)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(motherName)}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.inst)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(instDisplay)}${eiin ? ` [ ${escapeHtml(eiin)} ]` : ''}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.centre)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(centreText)}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.roll)}</span>
            <span class="at-meta-val">: <em>${escapeHtml(rollText)}</em> &nbsp; <strong>${escapeHtml(labels.reg)}</strong> <em>${escapeHtml(regText)}</em></span>
          </div>
          <div class="at-meta-row">
            <span class="at-meta-label">${escapeHtml(labels.type)}</span>
            <span class="at-meta-val">: <strong>${escapeHtml(studentTypeText)}</strong>${showMeritRow && row.meritEligible && row.meritRank !== null ? ` &nbsp; · &nbsp; <strong>${escapeHtml(labels.merit)}:</strong> <em>${escapeHtml(formatNumber(row.meritRank, fmt))}</em>` : ''}</span>
          </div>
        </section>

        <!-- Main Academic Transcript Table -->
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
              <tr>
                <td class="at-td-center">${escapeHtml(isBn ? formatNumber(s.sl, 'bn') : String(s.sl))}</td>
                <td class="at-td-sub">${renderSubName(s)}</td>
                ${showMarks ? `<td class="at-td-center">${s.status === 'absent' ? (isBn ? 'অনু' : 'ABS') : s.obtained !== null ? escapeHtml(`${formatNumber(s.obtained, fmt)}/${formatNumber(s.fullMarks, fmt)}`) : '—'}</td>` : ''}
                <td class="at-td-center">${escapeHtml(s.grade || '-')}</td>
                <td class="at-td-center">${escapeHtml(s.gpFormatted)}</td>
                ${idx === 0 && model.hasAdditional ? `<td class="at-td-gpa-big" rowspan="${mainCount}">${escapeHtml(model.gpaWithoutAdditionalText)}</td>` : ''}
                ${idx === 0 ? `<td class="at-td-gpa-big at-td-gpa-final" rowspan="${Math.max(1, totalBodyRows)}">${escapeHtml(model.finalGpaText)}</td>` : ''}
              </tr>
            `).join('')}

            ${model.hasAdditional ? `
              <tr class="at-add-heading-row">
                <td colspan="${colSpanSubHeader + (model.hasAdditional ? 1 : 0)}"><strong>${escapeHtml(labels.additional)}</strong></td>
              </tr>
              ${model.additionalSubjects.map((s, idx) => `
                <tr>
                  <td class="at-td-center">${escapeHtml(isBn ? formatNumber(s.sl, 'bn') : String(s.sl))}</td>
                  <td class="at-td-sub">${renderSubName(s)}</td>
                  ${showMarks ? `<td class="at-td-center">${s.status === 'absent' ? (isBn ? 'অনু' : 'ABS') : s.obtained !== null ? escapeHtml(`${formatNumber(s.obtained, fmt)}/${formatNumber(s.fullMarks, fmt)}`) : '—'}</td>` : ''}
                  <td class="at-td-center">${escapeHtml(s.grade || '-')}</td>
                  <td class="at-td-center">${escapeHtml(s.gpFormatted)}</td>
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

        <!-- Bottom Publication Date & Signature Row -->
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

  // Clone into an isolated offscreen A4 host (794px @ 96dpi = 210mm) so CSS transforms/theme never affect capture
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;background:#FFFFFF;z-index:-1;overflow:hidden;';
  const clone = sheetEl.cloneNode(true);
  clone.style.transform = 'none';
  clone.style.width = '794px';
  clone.style.minHeight = '1123px';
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
      width: 794,
      height: 1123,
      windowWidth: 794,
      windowHeight: 1123,
      onclone: (clonedDoc) => {
        // Ensure zero dark mode or oklch interference on cloned root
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

  const meritEnabled = computed ? computed.meritConfig.meritRankEnabled !== false : true;
  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const sectionsForFilter = ws.sections.filter((s) => {
    const cls = exam?.classId || filterClassId;
    return !cls || s.classId === cls;
  });

  // Filter selectable students (by section + quick search), preserving cohort ranks!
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

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header no-print">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'ডকুমেন্ট ও শিক্ষার্থীর মার্কশিট', 'Documents & Student Marksheet'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'বোর্ড স্ট্যান্ডার্ড A4 একাডেমিক ট্রান্সক্রিপ্ট তৈরি, সরাসরি প্রিন্ট এবং PDF ডাউনলোড করুন।', 'Generate official A4 Academic Transcripts with instant print and offline PDF download.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="doc-toggle-opts">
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

      ${optsOpen ? `
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(L(lang, 'মার্কশিট সেটিংস ও কাস্টমাইজেশন', 'Transcript Settings'))}</h2>
              <p class="card-desc">${escapeHtml(L(lang, 'পরিবর্তনগুলো স্বয়ংক্রিয়ভাবে সংরক্ষিত থাকবে এবং A4 প্রিন্ট ও PDF উভয়ে প্রযোজ্য হবে।', 'Changes are saved locally for both print and PDF output.'))}</p>
            </div>
          </div>
          <div class="doc-opts-grid">
            <div class="form-field">
              <label class="form-label" for="opt-lang">${escapeHtml(L(lang, 'মার্কশিটের ভাষা', 'Transcript Language'))}</label>
              <select id="opt-lang" class="form-select">
                <option value="en" ${transcriptOpts.transcriptLang === 'en' ? 'selected' : ''}>English (Board Format)</option>
                <option value="bn" ${transcriptOpts.transcriptLang === 'bn' ? 'selected' : ''}>বাংলা (Bangla Format)</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-top">${escapeHtml(L(lang, 'শীর্ষ শিরোনাম (ফাঁকা রাখলে প্রতিষ্ঠানের নাম)', 'Top Heading (blank = Institution)'))}</label>
              <input id="opt-top" class="form-input" type="text" value="${escapeHtml(transcriptOpts.topHeading)}" placeholder="BOARD OF INTERMEDIATE AND SECONDARY EDUCATION..." />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-sub">${escapeHtml(L(lang, 'উপ-শিরোনাম', 'Sub Heading'))}</label>
              <input id="opt-sub" class="form-input" type="text" value="${escapeHtml(transcriptOpts.subHeading)}" placeholder="BANGLADESH" />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-centre">${escapeHtml(L(lang, 'কেন্দ্রের নাম (ঐচ্ছিক)', 'Centre Name (Optional)'))}</label>
              <input id="opt-centre" class="form-input" type="text" value="${escapeHtml(transcriptOpts.centreName)}" placeholder="${escapeHtml(state.institution?.address || 'Centre / Class')}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-type">${escapeHtml(L(lang, 'শিক্ষার্থীর ধরন', 'Type of Student'))}</label>
              <input id="opt-type" class="form-input" type="text" value="${escapeHtml(transcriptOpts.studentType)}" placeholder="Regular" />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-pub">${escapeHtml(L(lang, 'ফলাফল প্রকাশের তারিখ', 'Publication Date'))}</label>
              <input id="opt-pub" class="form-input" type="text" value="${escapeHtml(transcriptOpts.pubDate)}" placeholder="7 November 2026." />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-s1">${escapeHtml(L(lang, 'বাম স্বাক্ষর লেবেল', 'Left Signature'))}</label>
              <input id="opt-s1" class="form-input" type="text" value="${escapeHtml(transcriptOpts.signLeft)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-s2">${escapeHtml(L(lang, 'মাঝের স্বাক্ষর লেবেল', 'Middle Signature'))}</label>
              <input id="opt-s2" class="form-input" type="text" value="${escapeHtml(transcriptOpts.signMid)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="opt-s3">${escapeHtml(L(lang, 'ডান স্বাক্ষর লেবেল', 'Right Signature'))}</label>
              <input id="opt-s3" class="form-input" type="text" value="${escapeHtml(transcriptOpts.signRight)}" />
            </div>
          </div>
          <div class="doc-opts-checks">
            <label class="doc-check-label">
              <input type="checkbox" id="opt-show-marks" ${transcriptOpts.showMarks ? 'checked' : ''} />
              <span>${escapeHtml(L(lang, 'বিষয়ভিত্তিক প্রাপ্ত নম্বর কলাম দেখান', 'Show numeric Marks column'))}</span>
            </label>
            ${meritEnabled ? `
              <label class="doc-check-label">
                <input type="checkbox" id="opt-show-merit" ${transcriptOpts.showMerit !== false ? 'checked' : ''} />
                <span>${escapeHtml(L(lang, 'মেধাক্রম প্রদর্শন করুন', 'Show Merit Position'))}</span>
              </label>
            ` : ''}
          </div>
        </section>
      ` : ''}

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
          <section class="doc-preview-stage" aria-label="A4 Academic Transcript Preview">
            <div class="doc-a4-viewport">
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

  container.querySelector('#doc-goto-exams')?.addEventListener('click', () => navigate('exams'));
  container.querySelector('#doc-goto-marks')?.addEventListener('click', () => navigate('marks'));

  container.querySelector('#doc-toggle-opts')?.addEventListener('click', () => {
    optsOpen = !optsOpen;
    renderDocumentsWorkspace(container, { reloadDb: false });
  });

  const bindOpt = (id, key, isCheckbox = false) => {
    const el = container.querySelector(id);
    if (!el) return;
    el.addEventListener(isCheckbox ? 'change' : 'input', () => {
      transcriptOpts = { ...transcriptOpts, [key]: isCheckbox ? el.checked : el.value };
      saveOpts(transcriptOpts);
      if (isCheckbox || id === '#opt-lang') {
        renderDocumentsWorkspace(container, { reloadDb: false });
      } else if (activeRow && model) {
        const viewport = container.querySelector('.doc-a4-viewport');
        if (viewport) {
          viewport.innerHTML = renderAcademicTranscriptHtml({
            row: activeRow,
            model,
            exam,
            ws,
            institution: state.institution,
            meritEnabled,
            opts: transcriptOpts,
          });
        }
      }
    });
  };
  bindOpt('#opt-lang', 'transcriptLang');
  bindOpt('#opt-top', 'topHeading');
  bindOpt('#opt-sub', 'subHeading');
  bindOpt('#opt-centre', 'centreName');
  bindOpt('#opt-type', 'studentType');
  bindOpt('#opt-pub', 'pubDate');
  bindOpt('#opt-s1', 'signLeft');
  bindOpt('#opt-s2', 'signMid');
  bindOpt('#opt-s3', 'signRight');
  bindOpt('#opt-show-marks', 'showMarks', true);
  bindOpt('#opt-show-merit', 'showMerit', true);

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
