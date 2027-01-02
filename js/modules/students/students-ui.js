/**
 * Smart Edu — Students Directory Module UI
 * Fast paginated management engineered for 5,000+ records in SmartEduDB.students.
 * Includes bilingual profiles, search/filtering, bulk paste import, UTF-8 CSV export,
 * profile view modal, annual class promotion, and link-aware safe deletion.
 */

import { escapeHtml } from '../../core/security.js';
import {
  icon,
  formatNumber,
  openModal,
  confirmDialog,
  showToast,
} from '../../core/utilities.js';
import { getState } from '../../state.js';
import {
  STUDENT_STATUSES,
  STUDENT_GENDERS,
  getStudentStatusLabel,
  getGenderLabel,
  computeStudentStats,
  parseQuickStudentLines,
  buildStudentsCsv,
  loadStudentsWorkspace,
  saveStudent,
  bulkImportStudents,
  bulkImportStudentProfiles,
  promoteStudents,
  deleteStudent,
} from './students-service.js';
import {
  buildStudentsTemplateSheets,
  parseStudentsImportAoa,
} from './students-excel-service.js';
import {
  preloadXlsx,
  downloadMarksExcelWorkbook,
  downloadMarksCsvFallback,
  readExcelFileToAoa,
} from '../marks/marks-excel.js';

const PAGE_SIZE = 50;

let searchQuery = '';
let filterYearId = '';
let filterClassId = '';
let filterSectionId = '';
let filterGroupId = '';
let filterStatus = '';
let currentPage = 1;
let selectedIds = new Set();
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

function statusPillClass(status) {
  if (status === 'inactive') return 'is-absent';
  if (status === 'archived') return 'is-exempt';
  return 'is-pass';
}

function getFilteredList(ws) {
  const q = searchQuery.trim().toLowerCase();
  return ws.students.filter((s) => {
    if (filterYearId && s.academicYearId !== filterYearId) return false;
    if (filterClassId === '__none__' && s.classId) return false;
    if (filterClassId && filterClassId !== '__none__' && s.classId !== filterClassId) return false;
    if (filterSectionId && s.sectionId !== filterSectionId) return false;
    if (filterGroupId && s.groupId !== filterGroupId) return false;
    if (filterStatus && (s.status || 'active') !== filterStatus) return false;
    if (q) {
      const hay = `${s.roll || ''} ${s.studentCode || ''} ${s.nameBn || ''} ${s.nameEn || ''} ${s.name || ''} ${s.mobile || ''} ${s.fatherName || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderKpiStrip(stats, lang, numFmt) {
  const cards = [
    { label: L(lang, 'মোট শিক্ষার্থী', 'Total Students'), value: stats.total, iconName: 'users', tone: 'kpi-tone-navy', meta: L(lang, 'সকল শিক্ষাবর্ষে', 'All records') },
    { label: L(lang, 'সক্রিয় শিক্ষার্থী', 'Active'), value: stats.active, iconName: 'checkCircle', tone: 'kpi-tone-green', meta: L(lang, 'বর্তমানে অধ্যয়নরত', 'Currently enrolled') },
    { label: L(lang, 'ছাত্র / ছাত্রী', 'Male / Female'), value: `${formatNumber(stats.male, numFmt)} / ${formatNumber(stats.female, numFmt)}`, isRaw: true, iconName: 'award', tone: 'kpi-tone-blue', meta: L(lang, 'তথ্য অনুযায়ী', 'By recorded gender') },
    { label: L(lang, 'নিষ্ক্রিয় / প্রাক্তন', 'Inactive / Archived'), value: stats.inactive + stats.archived, iconName: 'clock', tone: 'kpi-tone-gold', meta: L(lang, `নিষ্ক্রিয়: ${formatNumber(stats.inactive, numFmt)} · প্রাক্তন: ${formatNumber(stats.archived, numFmt)}`, `Inact: ${formatNumber(stats.inactive, numFmt)} · Arch: ${formatNumber(stats.archived, numFmt)}`) },
  ];

  return `
    <div class="mk-kpi-grid">
      ${cards.map((c) => `
        <div class="exam-kpi-card ${c.tone}">
          <div class="exam-kpi-top">
            <span class="exam-kpi-label">${escapeHtml(c.label)}</span>
            <span class="kpi-icon">${icon(c.iconName, 'icon-sm')}</span>
          </div>
          <div class="exam-kpi-value tabular-nums">${escapeHtml(c.isRaw ? c.value : formatNumber(c.value, numFmt))}</div>
          <div class="exam-kpi-meta">${escapeHtml(c.meta)}</div>
        </div>
      `).join('')}
    </div>
  `;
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

function buildActiveScopeLabel(ws, lang) {
  const parts = [];
  if (filterYearId) {
    const yr = ws.academicYears.find((y) => y.id === filterYearId);
    if (yr) parts.push(yr.name);
  }
  if (filterClassId && filterClassId !== '__none__') {
    const cls = ws.classes.find((c) => c.id === filterClassId);
    if (cls) parts.push(displayEntityName(cls, lang));
  }
  if (filterSectionId) {
    const sec = ws.sections.find((s) => s.id === filterSectionId);
    if (sec) parts.push(displayEntityName(sec, lang));
  }
  return parts.join(' · ');
}

function handleDownloadStudentTemplate(ws, lang) {
  const tpl = buildStudentsTemplateSheets({
    lang,
    scopeLabel: buildActiveScopeLabel(ws, lang),
  });
  downloadMarksExcelWorkbook(tpl)
    .then((res) => {
      showToast(
        L(
          lang,
          `নমুনা Excel ডাউনলোড হয়েছে (${res.filename})।`,
          `Sample Excel downloaded (${res.filename}).`,
        ),
        'success',
      );
    })
    .catch(() => {
      try {
        downloadMarksCsvFallback({
          filename: tpl.filename,
          aoa: tpl.sheets[0]?.aoa || [],
        });
        showToast(
          L(
            lang,
            'Excel ইঞ্জিন লোড না হওয়ায় CSV নমুনা ডাউনলোড হয়েছে (Excel-এ খোলা যাবে)।',
            'Downloaded UTF-8 CSV sample instead (opens cleanly in Excel).',
          ),
          'warning',
        );
      } catch {
        showToast(
          L(lang, 'নমুনা ফাইল ডাউনলোড করা যায়নি।', 'Failed to download sample file.'),
          'danger',
        );
      }
    });
}

function openStudentsExcelPreviewModal({ container, aoa, fileName, ws, lang, numFmt }) {
  const defaultYearId = filterYearId || ws.academicYears.find((y) => y.isCurrent)?.id || ws.academicYears[0]?.id || '';
  const defaultClassId = filterClassId && filterClassId !== '__none__' ? filterClassId : '';
  const defaultSectionId = defaultClassId ? filterSectionId : '';
  const defaultGroupId = filterGroupId || '';

  let targetScope = {
    academicYearId: defaultYearId,
    classId: defaultClassId,
    sectionId: defaultSectionId,
    groupId: defaultGroupId,
  };

  let latestParsed = parseStudentsImportAoa({
    aoa,
    existingStudents: ws.students,
    scope: targetScope,
  });

  if (!latestParsed.ok) {
    showToast(L(lang, latestParsed.errorBn, latestParsed.errorEn), 'danger');
    return;
  }

  openModal({
    title: L(lang, 'শিক্ষার্থী Excel আপলোড প্রিভিউ', 'Student Excel Upload Preview'),
    maxWidth: '860px',
    bodyHtml: `
      <div class="stack-md">
        <p class="mk-imp-note" style="margin:0;">
          ${escapeHtml(L(
            lang,
            `ফাইল: ${fileName || 'Excel'} · আপলোডের আগে শিক্ষাবর্ষ, শ্রেণি ও শাখা নিশ্চিত করুন। ডুপ্লিকেট রোল বা আইডি স্বয়ংক্রিয়ভাবে বাদ দেওয়া হবে।`,
            `File: ${fileName || 'Excel'} · Confirm academic year, class, and section before importing. Duplicate rolls or IDs are skipped automatically.`,
          ))}
        </p>

        <div class="form-grid" id="stu-imp-scope-grid">
          ${ws.academicYears.length > 0 ? `
            <div class="form-group">
              <label class="form-label" for="stu-imp-year">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</label>
              <select id="stu-imp-year" class="form-select">
                <option value="">${escapeHtml(L(lang, '— নির্বাচন নয় —', '— None —'))}</option>
                ${ws.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${targetScope.academicYearId === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
              </select>
            </div>
          ` : ''}
          ${ws.classes.length > 0 ? `
            <div class="form-group">
              <label class="form-label" for="stu-imp-class">${escapeHtml(L(lang, 'শ্রেণি', 'Class'))}</label>
              <select id="stu-imp-class" class="form-select">
                <option value="">${escapeHtml(L(lang, '— শ্রেণিহীন —', '— No Class —'))}</option>
                ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${targetScope.classId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
              </select>
            </div>
          ` : ''}
          ${ws.sections.length > 0 ? `
            <div class="form-group">
              <label class="form-label" for="stu-imp-sec">${escapeHtml(L(lang, 'শাখা', 'Section'))}</label>
              <select id="stu-imp-sec" class="form-select"></select>
            </div>
          ` : ''}
          ${ws.groups.length > 0 ? `
            <div class="form-group">
              <label class="form-label" for="stu-imp-grp">${escapeHtml(L(lang, 'বিভাগ', 'Group'))}</label>
              <select id="stu-imp-grp" class="form-select">
                <option value="">${escapeHtml(L(lang, '— প্রযোজ্য নয় —', '— None —'))}</option>
                ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}" ${targetScope.groupId === g.id ? 'selected' : ''}>${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
              </select>
            </div>
          ` : ''}
        </div>

        <div id="stu-imp-preview-host"></div>
      </div>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" id="stu-imp-cancel">${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="button" class="btn btn-primary" id="stu-imp-save" ${latestParsed.stats.valid === 0 ? 'disabled' : ''}>
        ${icon('upload', 'icon-sm')}
        <span id="stu-imp-save-label"></span>
      </button>
    `,
    onMount: (root, close) => {
      const yearEl = root.querySelector('#stu-imp-year');
      const classEl = root.querySelector('#stu-imp-class');
      const secEl = root.querySelector('#stu-imp-sec');
      const grpEl = root.querySelector('#stu-imp-grp');
      const previewHost = root.querySelector('#stu-imp-preview-host');
      const saveBtn = root.querySelector('#stu-imp-save');
      const saveLabel = root.querySelector('#stu-imp-save-label');

      const syncSectionOptions = () => {
        if (!secEl) return;
        const filteredSecs = ws.sections.filter((s) => !targetScope.classId || s.classId === targetScope.classId);
        if (!filteredSecs.some((s) => s.id === targetScope.sectionId)) {
          targetScope.sectionId = '';
        }
        secEl.innerHTML = `<option value="">${escapeHtml(L(lang, '— শাখাহীন —', '— None —'))}</option>`
          + filteredSecs.map((s) => `<option value="${escapeHtml(s.id)}" ${targetScope.sectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('');
      };

      const renderPreview = () => {
        latestParsed = parseStudentsImportAoa({
          aoa,
          existingStudents: ws.students,
          scope: targetScope,
        });

        const { stats, rows } = latestParsed;
        const previewRows = rows.slice(0, 60);

        if (saveBtn) saveBtn.disabled = stats.valid === 0;
        if (saveLabel) {
          saveLabel.textContent = L(
            lang,
            `সঠিক ${formatNumber(stats.valid, numFmt)} জন আপলোড করুন`,
            `Import ${stats.valid} Valid Student(s)`,
          );
        }

        if (!previewHost) return;
        previewHost.innerHTML = `
          <div class="mk-imp-stats">
            <div class="mk-imp-stat"><span>${escapeHtml(L(lang, 'মোট সারি', 'Total Rows'))}</span><strong>${escapeHtml(formatNumber(stats.total, numFmt))}</strong></div>
            <div class="mk-imp-stat is-pass"><span>${escapeHtml(L(lang, 'নতুন যোগযোগ্য', 'Ready to Import'))}</span><strong>${escapeHtml(formatNumber(stats.valid, numFmt))}</strong></div>
            <div class="mk-imp-stat is-ex"><span>${escapeHtml(L(lang, 'ডুপ্লিকেট / বাদ', 'Duplicate / Skip'))}</span><strong>${escapeHtml(formatNumber(stats.duplicate, numFmt))}</strong></div>
            <div class="mk-imp-stat is-err"><span>${escapeHtml(L(lang, 'ভুল / অসম্পূর্ণ', 'Invalid'))}</span><strong>${escapeHtml(formatNumber(stats.invalid, numFmt))}</strong></div>
          </div>

          ${stats.valid === 0 ? `
            <p class="mk-imp-note is-warn">${escapeHtml(L(
              lang,
              'নতুন যোগ করার মতো কোনো শিক্ষার্থী নেই। রোল, নাম বা নির্বাচিত শ্রেণি/শাখা যাচাই করুন।',
              'No new valid students found to import. Check roll, name, or selected class/section.',
            ))}</p>
          ` : ''}

          <div class="mk-imp-table-wrap">
            <table class="data-table mk-imp-table">
              <thead>
                <tr>
                  <th class="col-center" style="width:52px;">${escapeHtml(L(lang, 'সারি', 'Row'))}</th>
                  <th class="col-center" style="width:68px;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                  <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম ও আইডি', 'Name & ID'))}</th>
                  <th>${escapeHtml(L(lang, 'পিতা / মোবাইল', 'Father / Mobile'))}</th>
                  <th class="col-center">${escapeHtml(L(lang, 'লিঙ্গ', 'Gender'))}</th>
                  <th class="col-center">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
                </tr>
              </thead>
              <tbody>
                ${previewRows.map((item) => {
                  const d = item.data || {};
                  const rowCls = item.status === 'invalid'
                    ? 'mk-imp-row-err'
                    : (item.status === 'duplicate' ? 'mk-imp-row-muted' : '');
                  const pillCls = item.status === 'valid'
                    ? 'is-pass'
                    : (item.status === 'duplicate' ? 'is-exempt' : 'is-absent');
                  const statusMsg = L(lang, item.messageBn, item.messageEn);
                  const displayName = lang === 'bn'
                    ? (d.nameBn || d.name || d.nameEn || '—')
                    : (d.nameEn || d.name || d.nameBn || '—');
                  return `
                    <tr class="${rowCls}">
                      <td class="col-center tabular-nums">${escapeHtml(formatNumber(item.rowNumber, numFmt))}</td>
                      <td class="col-center tabular-nums"><strong>${escapeHtml(d.roll || '—')}</strong></td>
                      <td>
                        <div>${escapeHtml(displayName)}${d.studentCode ? ` <span class="sub-code-tag">${escapeHtml(d.studentCode)}</span>` : ''}</div>
                        ${lang === 'bn' && d.nameEn && d.nameEn !== displayName ? `<div class="acad-subtext">${escapeHtml(d.nameEn)}</div>` : ''}
                      </td>
                      <td>
                        <div>${escapeHtml(d.fatherName || '—')}</div>
                        ${d.mobile ? `<div class="acad-subtext tabular-nums">${escapeHtml(d.mobile)}</div>` : ''}
                      </td>
                      <td class="col-center">${escapeHtml(d.gender ? getGenderLabel(d.gender, lang) : '—')}</td>
                      <td class="col-center">
                        <span class="mk-pill ${pillCls}" title="${escapeHtml(statusMsg)}">${escapeHtml(statusMsg)}</span>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>

          ${rows.length > previewRows.length ? `
            <p class="mk-imp-note">${escapeHtml(L(
              lang,
              `মোট ${formatNumber(rows.length, numFmt)}টি সারির মধ্যে প্রথম ${formatNumber(previewRows.length, numFmt)}টি দেখানো হয়েছে। আপলোডের সময় সব সঠিক সারি সংরক্ষিত হবে।`,
              `Showing first ${previewRows.length} of ${rows.length} rows. All valid rows will be imported.`,
            ))}</p>
          ` : ''}
        `;
      };

      syncSectionOptions();
      renderPreview();

      yearEl?.addEventListener('change', () => {
        targetScope.academicYearId = yearEl.value;
        renderPreview();
      });
      classEl?.addEventListener('change', () => {
        targetScope.classId = classEl.value;
        syncSectionOptions();
        renderPreview();
      });
      secEl?.addEventListener('change', () => {
        targetScope.sectionId = secEl.value;
        renderPreview();
      });
      grpEl?.addEventListener('change', () => {
        targetScope.groupId = grpEl.value;
        renderPreview();
      });

      root.querySelector('#stu-imp-cancel')?.addEventListener('click', close);
      saveBtn?.addEventListener('click', async () => {
        const validProfiles = latestParsed.rows
          .filter((r) => r.status === 'valid')
          .map((r) => r.data);
        if (validProfiles.length === 0) return;

        saveBtn.disabled = true;
        try {
          const res = await bulkImportStudentProfiles(validProfiles, targetScope);
          close();
          showToast(
            L(
              lang,
              `${formatNumber(res.added, numFmt)} জন শিক্ষার্থী সফলভাবে আপলোড হয়েছে${res.skipped > 0 ? ` (${formatNumber(res.skipped, numFmt)}টি বাদ)` : ''}।`,
              `Imported ${res.added} student(s)${res.skipped > 0 ? ` (${res.skipped} skipped)` : ''}.`,
            ),
            'success',
          );
          await renderStudentsDirectoryModule(container, { reloadDb: true });
        } catch (err) {
          saveBtn.disabled = false;
          showToast(getErrText(err, lang), 'danger');
        }
      });
    },
  });
}

async function handleStudentExcelFileSelected({ container, file, ws, lang, numFmt }) {
  if (!file) return;
  try {
    const readRes = await readExcelFileToAoa(file);
    openStudentsExcelPreviewModal({
      container,
      aoa: readRes.aoa,
      fileName: file.name,
      ws,
      lang,
      numFmt,
    });
  } catch (err) {
    showToast(getErrText(err, lang), 'danger');
  }
}

function openStudentFormModal(container, ws, existing = null) {
  const lang = getState().prefs.language;
  const defaultYearId = existing?.academicYearId || filterYearId || ws.academicYears[0]?.id || '';
  const defaultClassId = existing?.classId || (filterClassId && filterClassId !== '__none__' ? filterClassId : '');
  const defaultSecId = existing?.sectionId || filterSectionId || '';
  const defaultGrpId = existing?.groupId || filterGroupId || '';

  const sectionsForClass = (cid) => ws.sections.filter((s) => !cid || s.classId === cid);

  openModal({
    title: existing ? L(lang, 'শিক্ষার্থীর তথ্য সম্পাদনা', 'Edit Student Profile') : L(lang, 'নতুন শিক্ষার্থী যোগ করুন', 'Add New Student'),
    maxWidth: '680px',
    bodyHtml: `
      <form id="stu-form" class="stack-md">
        <div class="stu-form-section-title">${escapeHtml(L(lang, 'একাডেমিক ও পরিচয় তথ্য', 'Academic & Identity'))}</div>
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="stu-roll">${escapeHtml(L(lang, 'রোল নম্বর', 'Roll Number'))} <span class="form-required">*</span></label>
            <input id="stu-roll" class="form-input" type="text" inputmode="numeric" value="${escapeHtml(existing?.roll || '')}" placeholder="যেমন: 1 বা ১" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-code">${escapeHtml(L(lang, 'শিক্ষার্থী আইডি (ঐচ্ছিক)', 'Student ID (optional)'))}</label>
            <input id="stu-code" class="form-input" type="text" value="${escapeHtml(existing?.studentCode || '')}" placeholder="e.g. STU-2026-001" />
          </div>

          <div class="form-field">
            <label class="form-label" for="stu-name-bn">${escapeHtml(L(lang, 'নাম (বাংলা)', 'Name (Bengali)'))} <span class="form-required">*</span></label>
            <input id="stu-name-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || existing?.name || '')}" placeholder="যেমন: মাহমুদুল হাসান" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-name-en">${escapeHtml(L(lang, 'নাম (ইংরেজি, ঐচ্ছিক)', 'Name (English, optional)'))}</label>
            <input id="stu-name-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. Mahmudul Hasan" />
          </div>

          <div class="form-field">
            <label class="form-label" for="stu-year">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</label>
            <select id="stu-year" class="form-select">
              <option value="">${escapeHtml(L(lang, '— নির্ধারিত নয় —', '— Not specified —'))}</option>
              ${ws.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${defaultYearId === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-class">${escapeHtml(L(lang, 'শ্রেণি (ঐচ্ছিক)', 'Class (optional)'))}</label>
            <select id="stu-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— শ্রেণি ছাড়াই —', '— No specific class —'))}</option>
              ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${defaultClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="stu-section">${escapeHtml(L(lang, 'শাখা (ঐচ্ছিক)', 'Section (optional)'))}</label>
            <select id="stu-section" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— None —'))}</option>
              ${sectionsForClass(defaultClassId).map((s) => `<option value="${escapeHtml(s.id)}" ${defaultSecId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-group">${escapeHtml(L(lang, 'বিভাগ (ঐচ্ছিক)', 'Group (optional)'))}</label>
            <select id="stu-group" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সাধারণ / কোনো বিভাগ নয় —', '— None —'))}</option>
              ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}" ${defaultGrpId === g.id ? 'selected' : ''}>${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="stu-form-section-title">${escapeHtml(L(lang, 'অভিভাবক ও ব্যক্তিগত তথ্য (ঐচ্ছিক)', 'Guardian & Personal Info (optional)'))}</div>
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="stu-father">${escapeHtml(L(lang, 'পিতার নাম', 'Father Name'))}</label>
            <input id="stu-father" class="form-input" type="text" value="${escapeHtml(existing?.fatherName || '')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-mother">${escapeHtml(L(lang, 'মাতার নাম', 'Mother Name'))}</label>
            <input id="stu-mother" class="form-input" type="text" value="${escapeHtml(existing?.motherName || '')}" />
          </div>

          <div class="form-field">
            <label class="form-label" for="stu-mobile">${escapeHtml(L(lang, 'মোবাইল নম্বর', 'Mobile Number'))}</label>
            <input id="stu-mobile" class="form-input" type="tel" value="${escapeHtml(existing?.mobile || '')}" placeholder="01XXXXXXXXX" />
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-gender">${escapeHtml(L(lang, 'লিঙ্গ', 'Gender'))}</label>
            <select id="stu-gender" class="form-select">
              ${STUDENT_GENDERS.map((g) => `<option value="${escapeHtml(g.id)}" ${(existing?.gender || '') === g.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? g.bn : g.en)}</option>`).join('')}
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="stu-dob">${escapeHtml(L(lang, 'জন্ম তারিখ', 'Date of Birth'))}</label>
            <input id="stu-dob" class="form-input" type="date" value="${escapeHtml(existing?.dob || '')}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="stu-status">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</label>
            <select id="stu-status" class="form-select">
              ${STUDENT_STATUSES.map((s) => `<option value="${escapeHtml(s.id)}" ${(existing?.status || 'active') === s.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? s.bn : s.en)}</option>`).join('')}
            </select>
          </div>

          <div class="form-field is-full">
            <label class="form-label" for="stu-address">${escapeHtml(L(lang, 'ঠিকানা', 'Address'))}</label>
            <input id="stu-address" class="form-input" type="text" value="${escapeHtml(existing?.address || '')}" />
          </div>
        </div>

        <div id="stu-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="stu-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Student'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#stu-modal-error');
      const classSel = root.querySelector('#stu-class');
      const secSel = root.querySelector('#stu-section');

      classSel?.addEventListener('change', () => {
        const secs = sectionsForClass(classSel.value);
        if (secSel) {
          secSel.innerHTML = `
            <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— None —'))}</option>
            ${secs.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
          `;
        }
      });

      root.querySelector('#stu-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.hidden = true;
        try {
          await saveStudent({
            id: existing?.id || null,
            roll: root.querySelector('#stu-roll')?.value,
            studentCode: root.querySelector('#stu-code')?.value,
            nameBn: root.querySelector('#stu-name-bn')?.value,
            nameEn: root.querySelector('#stu-name-en')?.value,
            academicYearId: root.querySelector('#stu-year')?.value,
            classId: classSel?.value,
            sectionId: secSel?.value,
            groupId: root.querySelector('#stu-group')?.value,
            fatherName: root.querySelector('#stu-father')?.value,
            motherName: root.querySelector('#stu-mother')?.value,
            mobile: root.querySelector('#stu-mobile')?.value,
            gender: root.querySelector('#stu-gender')?.value,
            dob: root.querySelector('#stu-dob')?.value,
            status: root.querySelector('#stu-status')?.value,
            address: root.querySelector('#stu-address')?.value,
          });
          close();
          showToast(L(lang, 'শিক্ষার্থীর তথ্য সফলভাবে সংরক্ষণ হয়েছে।', 'Student profile saved.'), 'success');
          await renderStudentsDirectoryModule(container, { reloadDb: true });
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

function openBulkImportModal(container, ws) {
  const lang = getState().prefs.language;
  const numFmt = getState().prefs.numberFormat;
  const defaultYearId = filterYearId || ws.academicYears[0]?.id || '';
  const defaultClassId = filterClassId && filterClassId !== '__none__' ? filterClassId : '';

  const sectionsForClass = (cid) => ws.sections.filter((s) => !cid || s.classId === cid);

  openModal({
    title: L(lang, 'একসাথে অনেক শিক্ষার্থী যোগ করুন', 'Bulk Import Students'),
    maxWidth: '600px',
    bodyHtml: `
      <form id="stu-bulk-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="sb-year">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</label>
            <select id="sb-year" class="form-select">
              <option value="">${escapeHtml(L(lang, '— নির্ধারিত নয় —', '— None —'))}</option>
              ${ws.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${defaultYearId === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="sb-class">${escapeHtml(L(lang, 'শ্রেণি (ঐচ্ছিক)', 'Class (optional)'))}</label>
            <select id="sb-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— শ্রেণি ছাড়াই —', '— None —'))}</option>
              ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${defaultClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="sb-section">${escapeHtml(L(lang, 'শাখা (ঐচ্ছিক)', 'Section (optional)'))}</label>
            <select id="sb-section" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— None —'))}</option>
              ${sectionsForClass(defaultClassId).map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="sb-group">${escapeHtml(L(lang, 'বিভাগ (ঐচ্ছিক)', 'Group (optional)'))}</label>
            <select id="sb-group" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সাধারণ —', '— None —'))}</option>
              ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-field">
          <label class="form-label" for="sb-text">${escapeHtml(L(lang, 'প্রতি লাইনে একজন শিক্ষার্থী (রোল, নাম)', 'One student per line (Roll, Name)'))}</label>
          <textarea id="sb-text" class="form-textarea" rows="7" placeholder="1, মাহমুদুল হাসান&#10;2, আরিফুল ইসলাম&#10;৩, ফাতেমা খাতুন"></textarea>
          <div id="sb-preview" class="grading-scale-preview">${escapeHtml(L(lang, 'কমা, ট্যাব, হাইফেন বা স্পেস দিয়ে রোল ও নাম আলাদা করুন।', 'Separate roll and name with comma, tab, hyphen, or space.'))}</div>
        </div>
        <div id="sb-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="stu-bulk-form" class="btn btn-primary">${escapeHtml(L(lang, 'তালিকা সংরক্ষণ করুন', 'Import All'))}</button>
    `,
    onMount: (root, close) => {
      const textEl = root.querySelector('#sb-text');
      const prevEl = root.querySelector('#sb-preview');
      const errEl = root.querySelector('#sb-error');
      const classSel = root.querySelector('#sb-class');
      const secSel = root.querySelector('#sb-section');

      classSel?.addEventListener('change', () => {
        const secs = sectionsForClass(classSel.value);
        if (secSel) {
          secSel.innerHTML = `
            <option value="">${escapeHtml(L(lang, '— সকল শাখা —', '— None —'))}</option>
            ${secs.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
          `;
        }
      });

      textEl?.addEventListener('input', () => {
        const { parsed, errors } = parseQuickStudentLines(textEl.value);
        if (!prevEl) return;
        if (parsed.length === 0 && errors.length === 0) {
          prevEl.textContent = L(lang, 'কমা, ট্যাব, হাইফেন বা স্পেস দিয়ে রোল ও নাম আলাদা করুন।', 'Separate roll and name with comma, tab, hyphen, or space.');
          prevEl.style.color = '';
          return;
        }
        prevEl.textContent = L(
          lang,
          `শনাক্ত হয়েছে: ${formatNumber(parsed.length, numFmt)} জন শিক্ষার্থী${errors.length ? ` · ভুল লাইন: ${formatNumber(errors.length, numFmt)}টি` : ''}`,
          `Detected: ${parsed.length} student(s)${errors.length ? ` · Invalid lines: ${errors.length}` : ''}`,
        );
        prevEl.style.color = errors.length ? 'var(--color-warning)' : 'var(--color-success)';
      });

      root.querySelector('#stu-bulk-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.hidden = true;
        const { parsed, errors } = parseQuickStudentLines(textEl?.value);
        if (parsed.length === 0) {
          if (errEl) {
            errEl.textContent = errors[0] || L(lang, 'সঠিক ফরম্যাটে রোল ও নাম লিখুন।', 'Enter valid roll and name lines.');
            errEl.hidden = false;
          }
          return;
        }
        try {
          const res = await bulkImportStudents(parsed, {
            academicYearId: root.querySelector('#sb-year')?.value || '',
            classId: classSel?.value || '',
            sectionId: secSel?.value || '',
            groupId: root.querySelector('#sb-group')?.value || '',
          });
          close();
          showToast(
            L(
              lang,
              `${res.added} জন শিক্ষার্থী যোগ হয়েছে${res.skipped ? ` (${res.skipped} জন ডুপ্লিকেট বাদ)` : ''}।`,
              `Imported ${res.added} student(s)${res.skipped ? ` (${res.skipped} duplicate skipped)` : ''}.`,
            ),
            'success',
          );
          await renderStudentsDirectoryModule(container, { reloadDb: true });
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

function openPromotionModal(container, ws) {
  const lang = getState().prefs.language;
  const numFmt = getState().prefs.numberFormat;
  const ids = Array.from(selectedIds);
  const sectionsForClass = (cid) => ws.sections.filter((s) => !cid || s.classId === cid);

  openModal({
    title: L(lang, 'শিক্ষার্থী প্রমোশন / শ্রেণি পরিবর্তন', 'Promote Students'),
    maxWidth: '520px',
    bodyHtml: `
      <form id="stu-promo-form" class="stack-md">
        <p style="margin:0;font-size:0.9rem;color:var(--text-secondary);">
          ${escapeHtml(L(lang, `নির্বাচিত ${formatNumber(ids.length, numFmt)} জন শিক্ষার্থীকে নতুন শিক্ষাবর্ষ বা শ্রেণিতে স্থানান্তর করা হবে। পূর্বের নম্বর ও ফলাফল অক্ষুণ্ন থাকবে।`, `${ids.length} selected student(s) will be promoted to the target session/class. Historical marks and results remain preserved.`))}
        </p>
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="pr-year">${escapeHtml(L(lang, 'নতুন শিক্ষাবর্ষ', 'Target Academic Year'))}</label>
            <select id="pr-year" class="form-select">
              <option value="">${escapeHtml(L(lang, '— বর্তমান শিক্ষাবর্ষ রাখুন —', '— Keep current —'))}</option>
              ${ws.academicYears.map((y) => `<option value="${escapeHtml(y.id)}">${escapeHtml(y.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="pr-class">${escapeHtml(L(lang, 'নতুন শ্রেণি', 'Target Class'))}</label>
            <select id="pr-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— শ্রেণি ছাড়াই —', '— None —'))}</option>
              ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="pr-section">${escapeHtml(L(lang, 'নতুন শাখা (ঐচ্ছিক)', 'Target Section'))}</label>
            <select id="pr-section" class="form-select">
              <option value="">${escapeHtml(L(lang, '— কোনো শাখা নয় —', '— None —'))}</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="pr-group">${escapeHtml(L(lang, 'নতুন বিভাগ (ঐচ্ছিক)', 'Target Group'))}</label>
            <select id="pr-group" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সাধারণ —', '— None —'))}</option>
              ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="pr-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="stu-promo-form" class="btn btn-primary">${escapeHtml(L(lang, 'প্রমোশন সম্পন্ন করুন', 'Confirm Promotion'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#pr-error');
      const classSel = root.querySelector('#pr-class');
      const secSel = root.querySelector('#pr-section');

      classSel?.addEventListener('change', () => {
        const secs = sectionsForClass(classSel.value);
        if (secSel) {
          secSel.innerHTML = `
            <option value="">${escapeHtml(L(lang, '— কোনো শাখা নয় —', '— None —'))}</option>
            ${secs.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
          `;
        }
      });

      root.querySelector('#stu-promo-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.hidden = true;
        try {
          const res = await promoteStudents({
            studentIds: ids,
            targetYearId: root.querySelector('#pr-year')?.value || '',
            targetClassId: classSel?.value || '',
            targetSectionId: secSel?.value || '',
            targetGroupId: root.querySelector('#pr-group')?.value || '',
          });
          selectedIds.clear();
          close();
          showToast(
            L(lang, `${res.promoted} জন শিক্ষার্থীর প্রমোশন সফলভাবে সম্পন্ন হয়েছে।`, `Promoted ${res.promoted} student(s).`),
            'success',
          );
          await renderStudentsDirectoryModule(container, { reloadDb: true });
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

function openStudentProfileModal(container, ws, student) {
  const lang = getState().prefs.language;
  const numFmt = getState().prefs.numberFormat;
  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const secMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)]));
  const grpMap = new Map(ws.groups.map((g) => [g.id, displayEntityName(g, lang)]));

  const marksCount = ws.marks.filter((m) => m.studentId === student.id).length;
  const resultsCount = ws.results.filter((r) => r.studentId === student.id).length;

  openModal({
    title: L(lang, 'শিক্ষার্থীর প্রোফাইল', 'Student Profile'),
    maxWidth: '520px',
    bodyHtml: `
      <div class="stack-md">
        <div class="stu-profile-hero">
          <div class="stu-avatar">${escapeHtml((displayEntityName(student, lang) || '?').charAt(0))}</div>
          <div>
            <div class="stu-profile-name">${escapeHtml(displayEntityName(student, lang))}</div>
            <div class="acad-subtext tabular-nums">
              ${escapeHtml(L(lang, 'রোল', 'Roll'))}: <strong>${escapeHtml(formatNumber(student.roll, numFmt).replace(/,/g, ''))}</strong>
              ${student.studentCode ? ` · ID: ${escapeHtml(student.studentCode)}` : ''}
            </div>
          </div>
          <span class="mk-pill ${statusPillClass(student.status)}" style="margin-left:auto;">${escapeHtml(getStudentStatusLabel(student.status || 'active', lang))}</span>
        </div>

        <div class="kv-list">
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</span><span class="kv-value">${escapeHtml(yearMap.get(student.academicYearId) || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'শ্রেণি ও শাখা', 'Class & Section'))}</span><span class="kv-value">${escapeHtml(classMap.get(student.classId) || L(lang, 'শ্রেণিহীন', 'No class'))}${student.sectionId ? ` · ${escapeHtml(secMap.get(student.sectionId) || '')}` : ''}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'বিভাগ', 'Group'))}</span><span class="kv-value">${escapeHtml(grpMap.get(student.groupId) || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'লিঙ্গ', 'Gender'))}</span><span class="kv-value">${escapeHtml(getGenderLabel(student.gender || '', lang))}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'পিতার নাম', 'Father'))}</span><span class="kv-value">${escapeHtml(student.fatherName || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'মাতার নাম', 'Mother'))}</span><span class="kv-value">${escapeHtml(student.motherName || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'মোবাইল', 'Mobile'))}</span><span class="kv-value tabular-nums">${escapeHtml(student.mobile || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'জন্ম তারিখ', 'DOB'))}</span><span class="kv-value tabular-nums">${escapeHtml(student.dob || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'ঠিকানা', 'Address'))}</span><span class="kv-value">${escapeHtml(student.address || '—')}</span></div>
          <div class="kv-row"><span class="kv-key">${escapeHtml(L(lang, 'সংরক্ষিত নম্বর / ফলাফল', 'Marks / Results'))}</span><span class="kv-value tabular-nums">${escapeHtml(formatNumber(marksCount, numFmt))} / ${escapeHtml(formatNumber(resultsCount, numFmt))}</span></div>
        </div>
      </div>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বন্ধ করুন', 'Close'))}</button>
      <button type="button" class="btn btn-primary" id="stu-prof-edit">${escapeHtml(L(lang, 'সম্পাদনা করুন', 'Edit Profile'))}</button>
    `,
    onMount: (root, close) => {
      root.querySelector('#stu-prof-edit')?.addEventListener('click', () => {
        close();
        openStudentFormModal(container, ws, student);
      });
    },
  });
}

function renderTableBody(container, ws) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;

  const yearMap = new Map(ws.academicYears.map((y) => [y.id, y.name]));
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const secMap = new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)]));
  const grpMap = new Map(ws.groups.map((g) => [g.id, displayEntityName(g, lang)]));

  const filtered = getFilteredList(ws);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;
  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  const allOnPageSelected = pageItems.length > 0 && pageItems.every((s) => selectedIds.has(s.id));
  const host = container.querySelector('#stu-list-host');
  if (!host) return;

  const sectionsForFilter = ws.sections.filter((s) => !filterClassId || filterClassId === '__none__' || s.classId === filterClassId);

  if (ws.students.length === 0) {
    host.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো কোনো শিক্ষার্থী যোগ করা হয়নি', 'No students added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'একজন করে বিস্তারিত প্রোফাইল তৈরি করুন, Excel ফাইল আপলোড করুন অথবা রোল ও নাম পেস্ট করে পুরো শ্রেণির তালিকা তৈরি করুন।', 'Add detailed student profiles individually, upload an Excel file, or paste Roll & Name lines to import a class.'))}</div>
          <div class="row-wrap" style="justify-content:center;">
            <button type="button" class="btn btn-outline" id="stu-empty-excel">${icon('upload', 'icon-sm')} ${escapeHtml(L(lang, 'Excel আপলোড', 'Upload Excel'))}</button>
            <button type="button" class="btn btn-outline" id="stu-empty-bulk">${icon('plus', 'icon-sm')} ${escapeHtml(L(lang, 'একসাথে যোগ (Paste)', 'Bulk Paste'))}</button>
            <button type="button" class="btn btn-primary" id="stu-empty-add">+ ${escapeHtml(L(lang, 'নতুন শিক্ষার্থী', 'Add Student'))}</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector('#stu-empty-excel')?.addEventListener('click', () => {
      container.querySelector('#stu-excel-file-input')?.click();
    });
    host.querySelector('#stu-empty-bulk')?.addEventListener('click', () => openBulkImportModal(container, ws));
    host.querySelector('#stu-empty-add')?.addEventListener('click', () => openStudentFormModal(container, ws, null));
    return;
  }

  host.innerHTML = `
    <div class="card mk-grid-card">
      <div class="mk-toolbar">
        <div class="mk-search-wrap">
          <input id="stu-search" class="form-input mk-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(L(lang, 'রোল, নাম, আইডি বা মোবাইল খুঁজুন...', 'Search roll, name, ID, mobile...'))}" />
        </div>
        ${ws.academicYears.length > 0 ? `
          <select id="stu-f-year" class="form-select sub-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল শিক্ষাবর্ষ', 'All Years'))}</option>
            ${ws.academicYears.map((y) => `<option value="${escapeHtml(y.id)}" ${filterYearId === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>`).join('')}
          </select>
        ` : ''}
        ${ws.classes.length > 0 ? `
          <select id="stu-f-class" class="form-select sub-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল শ্রেণি', 'All Classes'))}</option>
            <option value="__none__" ${filterClassId === '__none__' ? 'selected' : ''}>${escapeHtml(L(lang, 'শ্রেণিহীন', 'No Class'))}</option>
            ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
          </select>
        ` : ''}
        ${sectionsForFilter.length > 0 ? `
          <select id="stu-f-sec" class="form-select sub-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল শাখা', 'All Sections'))}</option>
            ${sectionsForFilter.map((s) => `<option value="${escapeHtml(s.id)}" ${filterSectionId === s.id ? 'selected' : ''}>${escapeHtml(displayEntityName(s, lang))}</option>`).join('')}
          </select>
        ` : ''}
        <select id="stu-f-status" class="form-select sub-filter-select">
          <option value="">${escapeHtml(L(lang, 'সকল অবস্থা', 'All Status'))}</option>
          ${STUDENT_STATUSES.map((s) => `<option value="${escapeHtml(s.id)}" ${filterStatus === s.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? s.bn : s.en)}</option>`).join('')}
        </select>
      </div>

      ${selectedIds.size > 0 ? `
        <div class="stu-selection-bar">
          <span>${escapeHtml(L(lang, `${formatNumber(selectedIds.size, numFmt)} জন শিক্ষার্থী নির্বাচিত`, `${selectedIds.size} student(s) selected`))}</span>
          <div class="row-wrap">
            <button type="button" class="btn btn-outline btn-sm" id="stu-clear-sel">${escapeHtml(L(lang, 'নির্বাচন বাতিল', 'Clear'))}</button>
            <button type="button" class="btn btn-primary btn-sm" id="stu-promote-btn">${icon('arrowRight', 'icon-sm')} ${escapeHtml(L(lang, 'প্রমোশন দিন', 'Promote Selected'))}</button>
          </div>
        </div>
      ` : ''}

      ${pageItems.length === 0 ? `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই ফিল্টারে কোনো শিক্ষার্থী নেই', 'No students match this filter'))}</div>
        </div>
      ` : `
        <div class="table-wrap mk-table-wrap">
          <table class="data-table stu-table">
            <thead>
              <tr>
                <th class="col-center" style="width:42px;">
                  <input type="checkbox" id="stu-check-all" ${allOnPageSelected ? 'checked' : ''} aria-label="Select page" />
                </th>
                <th class="col-center" style="width:68px;">${escapeHtml(L(lang, 'রোল', 'Roll'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষার্থীর নাম ও আইডি', 'Student Name & ID'))}</th>
                <th>${escapeHtml(L(lang, 'শ্রেণি / শাখা', 'Class / Section'))}</th>
                <th>${escapeHtml(L(lang, 'অভিভাবক ও মোবাইল', 'Guardian & Mobile'))}</th>
                <th class="col-center">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'অ্যাকশন', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${pageItems.map((s) => {
                const clsLabel = s.classId ? (classMap.get(s.classId) || '—') : L(lang, 'শ্রেণিহীন', 'No Class');
                const secLabel = s.sectionId ? (secMap.get(s.sectionId) || '') : '';
                const grpLabel = s.groupId ? (grpMap.get(s.groupId) || '') : '';
                const yrLabel = yearMap.get(s.academicYearId) || '';
                return `
                  <tr>
                    <td class="col-center">
                      <input type="checkbox" class="stu-row-check" data-id="${escapeHtml(s.id)}" ${selectedIds.has(s.id) ? 'checked' : ''} aria-label="Select student" />
                    </td>
                    <td class="col-center tabular-nums"><strong>${escapeHtml(formatNumber(s.roll, numFmt).replace(/,/g, ''))}</strong></td>
                    <td>
                      <div class="mk-student-name">
                        ${escapeHtml(displayEntityName(s, lang))}
                        ${s.studentCode ? `<span class="sub-code-tag">${escapeHtml(s.studentCode)}</span>` : ''}
                      </div>
                      ${lang === 'bn' && s.nameEn ? `<div class="acad-subtext">${escapeHtml(s.nameEn)}</div>` : (lang === 'en' && s.nameBn ? `<div class="acad-subtext">${escapeHtml(s.nameBn)}</div>` : '')}
                    </td>
                    <td>
                      <div>${escapeHtml(clsLabel)}${secLabel ? ` · ${escapeHtml(secLabel)}` : ''}</div>
                      <div class="acad-subtext">${escapeHtml([yrLabel, grpLabel].filter(Boolean).join(' · ') || '—')}</div>
                    </td>
                    <td>
                      <div>${escapeHtml(s.fatherName || s.motherName || '—')}</div>
                      ${s.mobile ? `<div class="acad-subtext tabular-nums">${escapeHtml(s.mobile)}</div>` : ''}
                    </td>
                    <td class="col-center">
                      <span class="mk-pill ${statusPillClass(s.status)}">${escapeHtml(getStudentStatusLabel(s.status || 'active', lang))}</span>
                    </td>
                    <td class="col-num">
                      <div class="acad-row-actions" style="justify-content:flex-end;">
                        <button type="button" class="btn btn-outline btn-sm" data-stu-view="${escapeHtml(s.id)}">${escapeHtml(L(lang, 'বিস্তারিত', 'View'))}</button>
                        <button type="button" class="btn btn-outline btn-sm" data-stu-edit="${escapeHtml(s.id)}">${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}</button>
                        <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-stu-del="${escapeHtml(s.id)}">${escapeHtml(L(lang, 'মুছুন', 'Delete'))}</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>

        <div class="stu-pagination">
          <span class="acad-subtext tabular-nums">
            ${escapeHtml(L(
              lang,
              `দেখানো হচ্ছে ${formatNumber(startIdx + 1, numFmt)}–${formatNumber(startIdx + pageItems.length, numFmt)} / মোট ${formatNumber(filtered.length, numFmt)}`,
              `Showing ${startIdx + 1}–${startIdx + pageItems.length} of ${filtered.length}`,
            ))}
          </span>
          <div class="row-wrap">
            <button type="button" class="btn btn-outline btn-sm" id="stu-prev" ${currentPage <= 1 ? 'disabled' : ''}>← ${escapeHtml(L(lang, 'পূর্বের', 'Prev'))}</button>
            <span class="tabular-nums" style="font-size:0.86rem;font-weight:600;">${escapeHtml(formatNumber(currentPage, numFmt))} / ${escapeHtml(formatNumber(totalPages, numFmt))}</span>
            <button type="button" class="btn btn-outline btn-sm" id="stu-next" ${currentPage >= totalPages ? 'disabled' : ''}>${escapeHtml(L(lang, 'পরের', 'Next'))} →</button>
          </div>
        </div>
      `}
    </div>
  `;

  // Bind filters
  host.querySelector('#stu-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    currentPage = 1;
    renderTableBody(container, ws);
    const next = host.querySelector('#stu-search');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });
  host.querySelector('#stu-f-year')?.addEventListener('change', (e) => { filterYearId = e.target.value; currentPage = 1; renderTableBody(container, ws); });
  host.querySelector('#stu-f-class')?.addEventListener('change', (e) => { filterClassId = e.target.value; filterSectionId = ''; currentPage = 1; renderTableBody(container, ws); });
  host.querySelector('#stu-f-sec')?.addEventListener('change', (e) => { filterSectionId = e.target.value; currentPage = 1; renderTableBody(container, ws); });
  host.querySelector('#stu-f-status')?.addEventListener('change', (e) => { filterStatus = e.target.value; currentPage = 1; renderTableBody(container, ws); });

  // Selection
  host.querySelector('#stu-check-all')?.addEventListener('change', (e) => {
    if (e.target.checked) pageItems.forEach((s) => selectedIds.add(s.id));
    else pageItems.forEach((s) => selectedIds.delete(s.id));
    renderTableBody(container, ws);
  });
  host.querySelectorAll('.stu-row-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      const id = chk.getAttribute('data-id');
      if (chk.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      renderTableBody(container, ws);
    });
  });
  host.querySelector('#stu-clear-sel')?.addEventListener('click', () => {
    selectedIds.clear();
    renderTableBody(container, ws);
  });
  host.querySelector('#stu-promote-btn')?.addEventListener('click', () => openPromotionModal(container, ws));

  // Pagination
  host.querySelector('#stu-prev')?.addEventListener('click', () => { currentPage -= 1; renderTableBody(container, ws); });
  host.querySelector('#stu-next')?.addEventListener('click', () => { currentPage += 1; renderTableBody(container, ws); });

  // Row actions
  host.querySelectorAll('[data-stu-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = ws.students.find((s) => s.id === btn.getAttribute('data-stu-view'));
      if (target) openStudentProfileModal(container, ws, target);
    });
  });
  host.querySelectorAll('[data-stu-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = ws.students.find((s) => s.id === btn.getAttribute('data-stu-edit'));
      if (target) openStudentFormModal(container, ws, target);
    });
  });
  host.querySelectorAll('[data-stu-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-stu-del');
      const target = ws.students.find((s) => s.id === id);
      if (!target) return;
      const ok = await confirmDialog({
        title: L(lang, 'শিক্ষার্থী মুছে ফেলবেন?', 'Delete Student?'),
        message: L(
          lang,
          `“${displayEntityName(target, lang)}” (রোল ${target.roll}) মুছে ফেলা হবে। নম্বর বা ফলাফল সংরক্ষিত থাকলে মুছে ফেলা যাবে না।`,
          `"${displayEntityName(target, lang)}" (Roll ${target.roll}) will be deleted if no marks or results exist.`,
        ),
        confirmLabel: L(lang, 'মুছে ফেলুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteStudent(id);
        selectedIds.delete(id);
        showToast(L(lang, 'শিক্ষার্থীর তথ্য মুছে ফেলা হয়েছে।', 'Student deleted.'), 'success');
        await renderStudentsDirectoryModule(container, { reloadDb: true });
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
}

export async function renderStudentsDirectoryModule(container, { reloadDb = true } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;

  if (reloadDb || !cachedWs) {
    cachedWs = await loadStudentsWorkspace();
  }
  const ws = cachedWs;
  const stats = computeStudentStats(ws.students);

  // Drop stale selections
  const existingIds = new Set(ws.students.map((s) => s.id));
  for (const id of Array.from(selectedIds)) {
    if (!existingIds.has(id)) selectedIds.delete(id);
  }

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'শিক্ষার্থী তালিকা', 'Students Directory'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'শিক্ষার্থীর প্রোফাইল, রোল ও আইডি ব্যবস্থাপনা, একসাথে ইমপোর্ট, বার্ষিক প্রমোশন এবং Excel-বান্ধব CSV এক্সপোর্ট।', 'Manage student profiles, rolls, bulk import, annual promotion, and Excel-ready CSV export.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="stu-export-btn" ${ws.students.length === 0 ? 'disabled' : ''}>
            ${icon('download', 'icon-sm')}
            ${escapeHtml(L(lang, 'CSV এক্সপোর্ট', 'Export CSV'))}
          </button>
          <button type="button" class="btn btn-outline" id="stu-bulk-btn">
            ${icon('upload', 'icon-sm')}
            ${escapeHtml(L(lang, 'একসাথে যোগ', 'Bulk Import'))}
          </button>
          <button type="button" class="btn btn-primary" id="stu-add-btn">
            + ${escapeHtml(L(lang, 'নতুন শিক্ষার্থী', 'Add Student'))}
          </button>
        </div>
      </div>

      ${renderKpiStrip(stats, lang, numFmt)}

      <div class="mk-excel-bar">
        <div class="mk-excel-info">
          <span class="mk-excel-title">${escapeHtml(L(lang, 'Excel এর মাধ্যমে শিক্ষার্থী আপলোড', 'Upload Students via Excel'))}</span>
          <span class="mk-excel-desc">${escapeHtml(L(
            lang,
            'নমুনা Excel ফাইল ডাউনলোড করে রোল, নাম ও অভিভাবকের তথ্য পূরণ করে একবারে আপলোড করুন।',
            'Download the sample .xlsx template, fill roll, name, and guardian info, then upload in bulk.',
          ))}</span>
        </div>
        <div class="mk-excel-actions">
          <input type="file" id="stu-excel-file-input" accept=".xlsx,.xls,.csv,.ods" hidden />
          <button type="button" class="btn btn-outline btn-sm mk-excel-btn" id="stu-excel-template-btn">
            ${icon('download', 'icon-sm')}
            ${escapeHtml(L(lang, 'নমুনা ডাউনলোড', 'Download Sample'))}
          </button>
          <button type="button" class="btn btn-primary btn-sm mk-excel-btn" id="stu-excel-import-btn">
            ${icon('upload', 'icon-sm')}
            ${escapeHtml(L(lang, 'Excel আপলোড', 'Upload Excel'))}
          </button>
        </div>
      </div>

      <div id="stu-list-host"></div>
    </div>
  `;

  // Warm up local SheetJS silently so mobile downloads fire synchronously on tap.
  setTimeout(() => {
    preloadXlsx().catch(() => {});
  }, 120);

  container.querySelector('#stu-add-btn')?.addEventListener('click', () => openStudentFormModal(container, ws, null));
  container.querySelector('#stu-bulk-btn')?.addEventListener('click', () => openBulkImportModal(container, ws));
  container.querySelector('#stu-excel-template-btn')?.addEventListener('click', () => handleDownloadStudentTemplate(ws, lang));
  container.querySelector('#stu-excel-import-btn')?.addEventListener('click', () => {
    container.querySelector('#stu-excel-file-input')?.click();
  });
  container.querySelector('#stu-excel-file-input')?.addEventListener('change', async (e) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await handleStudentExcelFileSelected({ container, file, ws, lang, numFmt });
  });
  container.querySelector('#stu-export-btn')?.addEventListener('click', () => {
    const filtered = getFilteredList(ws);
    if (filtered.length === 0) {
      showToast(L(lang, 'এক্সপোর্ট করার মতো কোনো শিক্ষার্থী নেই।', 'No students to export.'), 'warning');
      return;
    }
    const csv = buildStudentsCsv(filtered, {
      yearMap: new Map(ws.academicYears.map((y) => [y.id, y.name])),
      classMap: new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)])),
      sectionMap: new Map(ws.sections.map((s) => [s.id, displayEntityName(s, lang)])),
      groupMap: new Map(ws.groups.map((g) => [g.id, displayEntityName(g, lang)])),
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(csv, `smart-edu-students-${stamp}.csv`);
    showToast(L(lang, 'CSV ফাইল ডাউনলোড হয়েছে।', 'CSV exported.'), 'success');
  });

  renderTableBody(container, ws);
}
