/**
 * Smart Edu — Academic Setup Module UI
 * Complete management for Academic Years, Classes, Sections, and Groups/Streams.
 * Persists everything locally inside SmartEduDB with full Bengali & English support.
 */

import { escapeHtml } from '../../core/security.js';
import { icon, formatNumber, formatDate, openModal, confirmDialog, showToast } from '../../core/utilities.js';
import { getState, setState, formatPrefs } from '../../state.js';
import {
  loadAcademicSnapshot,
  saveAcademicYear,
  setActiveAcademicYear,
  deleteAcademicYear,
  saveClass,
  reorderClass,
  deleteClass,
  saveSection,
  deleteSection,
  saveGroup,
  deleteGroup,
} from './academic-service.js';

let activeTab = 'years'; // 'years' | 'classes' | 'sections' | 'groups'
let selectedYearFilter = '';
let selectedClassFilter = '';
let cachedSnapshot = null;

const GROUP_PRESETS = [
  { nameBn: 'সাধারণ', nameEn: 'General', code: 'GEN' },
  { nameBn: 'বিজ্ঞান', nameEn: 'Science', code: 'SCI' },
  { nameBn: 'মানবিক', nameEn: 'Humanities', code: 'HUM' },
  { nameBn: 'ব্যবসায় শিক্ষা', nameEn: 'Business Studies', code: 'BUS' },
  { nameBn: 'হিফজ বিভাগ', nameEn: 'Hifz Department', code: 'HFZ' },
  { nameBn: 'মুজাব্বিদ / কিরাত', nameEn: 'Qirat / Tajweed', code: 'QRT' },
];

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

function renderSummaryStrip(snapshot, lang, numFmt) {
  const activeYear = snapshot.academicYears.find((y) => y.isCurrent);
  const cards = [
    {
      tab: 'years',
      iconName: 'calendar',
      label: L(lang, 'শিক্ষাবর্ষ', 'Academic Years'),
      value: formatNumber(snapshot.academicYears.length, numFmt),
      meta: activeYear
        ? L(lang, `সক্রিয়: ${activeYear.name}`, `Active: ${activeYear.name}`)
        : L(lang, 'সক্রিয় নেই', 'No active year'),
    },
    {
      tab: 'classes',
      iconName: 'layers',
      label: L(lang, 'মোট শ্রেণি', 'Classes'),
      value: formatNumber(snapshot.classes.length, numFmt),
      meta: L(lang, 'ক্রম অনুযায়ী সাজানো', 'Ordered list'),
    },
    {
      tab: 'sections',
      iconName: 'users',
      label: L(lang, 'মোট শাখা', 'Sections'),
      value: formatNumber(snapshot.sections.length, numFmt),
      meta: L(lang, 'শ্রেণিভিত্তিক শাখা', 'Per class'),
    },
    {
      tab: 'groups',
      iconName: 'bookOpen',
      label: L(lang, 'বিভাগ / গ্রুপ', 'Groups / Streams'),
      value: formatNumber(snapshot.groups.length, numFmt),
      meta: L(lang, 'স্কুল ও মাদ্রাসা বিভাগ', 'School & Madrasa'),
    },
  ];

  return `
    <div class="acad-summary-grid">
      ${cards.map((c) => `
        <button type="button" class="acad-summary-card ${activeTab === c.tab ? 'is-active' : ''}" data-acad-tab="${c.tab}">
          <span class="acad-summary-icon">${icon(c.iconName, 'icon-sm')}</span>
          <span class="acad-summary-copy">
            <span class="acad-summary-label">${escapeHtml(c.label)}</span>
            <span class="acad-summary-value tabular-nums">${escapeHtml(c.value)}</span>
            <span class="acad-summary-meta">${escapeHtml(c.meta)}</span>
          </span>
        </button>
      `).join('')}
    </div>
  `;
}

function renderYearsTab(snapshot, lang, numFmt, prefs) {
  const rows = snapshot.academicYears;
  return `
    <section class="card">
      <div class="card-header acad-card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'শিক্ষাবর্ষ ব্যবস্থাপনা', 'Academic Years'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'প্রতিষ্ঠানের সক্রিয় ও পূর্ববর্তী শিক্ষাবর্ষ যুক্ত ও পরিবর্তন করুন।', 'Add, edit, archive, and switch the active academic year.'))}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-year">
          + ${escapeHtml(L(lang, 'নতুন শিক্ষাবর্ষ', 'Add Year'))}
        </button>
      </div>

      ${rows.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('calendar')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো শিক্ষাবর্ষ নেই', 'No academic years yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'প্রথমে একটি শিক্ষাবর্ষ (যেমন: 2026 বা 2026-2027) যোগ করুন।', 'Add your first academic year (e.g. 2026 or 2026-2027).'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</th>
                <th>${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'শ্রেণি', 'Classes'))}</th>
                <th>${escapeHtml(L(lang, 'হালনাগাদ', 'Updated'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'করণীয়', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((year) => {
                const classCount = snapshot.classes.filter((c) => c.academicYearId === year.id).length;
                return `
                  <tr>
                    <td><strong>${escapeHtml(year.name)}</strong></td>
                    <td class="col-nowrap">
                      ${year.isCurrent
                        ? `<span class="acad-status-tag is-active">${escapeHtml(L(lang, 'সক্রিয়', 'Active'))}</span>`
                        : year.status === 'archived'
                          ? `<span class="acad-status-tag is-archived">${escapeHtml(L(lang, 'সংরক্ষিত', 'Archived'))}</span>`
                          : `<span class="acad-status-tag">${escapeHtml(L(lang, 'নিষ্ক্রিয়', 'Inactive'))}</span>`
                      }
                    </td>
                    <td class="col-num">${escapeHtml(formatNumber(classCount, numFmt))}</td>
                    <td class="col-nowrap">${escapeHtml(formatDate(year.updatedAt || year.createdAt, prefs))}</td>
                    <td class="col-num col-nowrap">
                      <div class="acad-row-actions">
                        ${!year.isCurrent ? `
                          <button type="button" class="btn btn-outline btn-sm" data-activate-year="${escapeHtml(year.id)}">
                            ${escapeHtml(L(lang, 'সক্রিয় করুন', 'Set Active'))}
                          </button>
                        ` : ''}
                        <button type="button" class="btn btn-outline btn-sm" data-edit-year="${escapeHtml(year.id)}">
                          ${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}
                        </button>
                        <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-year="${escapeHtml(year.id)}" ${year.isCurrent ? 'disabled' : ''}>
                          ${escapeHtml(L(lang, 'মুছুন', 'Delete'))}
                        </button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;
}

function renderClassesTab(snapshot, lang, numFmt) {
  const yearMap = new Map(snapshot.academicYears.map((y) => [y.id, y.name]));
  const filtered = snapshot.classes.filter((c) => !selectedYearFilter || c.academicYearId === selectedYearFilter);

  return `
    <section class="card">
      <div class="card-header acad-card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'শ্রেণি তালিকা ও ক্রম', 'Classes & Ordering'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'প্রতিটি শ্রেণি বাংলা ও ইংরেজি নাম, কোড এবং প্রদর্শনের ক্রমসহ সাজান।', 'Add classes with Bengali/English names, codes, and display order.'))}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-class">
          + ${escapeHtml(L(lang, 'নতুন শ্রেণি', 'Add Class'))}
        </button>
      </div>

      <div class="acad-toolbar">
        <div class="acad-filter-group">
          <label class="form-label" for="acad-year-filter">${escapeHtml(L(lang, 'শিক্ষাবর্ষ অনুযায়ী:', 'Filter by year:'))}</label>
          <select id="acad-year-filter" class="form-select acad-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল শিক্ষাবর্ষ', 'All academic years'))}</option>
            ${snapshot.academicYears.map((y) => `
              <option value="${escapeHtml(y.id)}" ${selectedYearFilter === y.id ? 'selected' : ''}>
                ${escapeHtml(y.name)}${y.isCurrent ? L(lang, ' (সক্রিয়)', ' (Active)') : ''}
              </option>
            `).join('')}
          </select>
        </div>
      </div>

      ${filtered.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('layers')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো শ্রেণি যোগ করা হয়নি', 'No classes added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, '“নতুন শ্রেণি” বাটনে ক্লিক করে ৬ষ্ঠ, ৭ম, দাখিল বা ইবতেদায়ী শ্রেণি যোগ করুন।', 'Click "Add Class" to create classes like Class 6, Class 7, or Madrasa levels.'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'ক্রম', 'Order'))}</th>
                <th>${escapeHtml(L(lang, 'শ্রেণির নাম', 'Class Name'))}</th>
                <th>${escapeHtml(L(lang, 'কোড', 'Code'))}</th>
                <th>${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'শাখা', 'Sections'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'করণীয়', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((cls, idx) => {
                const secCount = snapshot.sections.filter((s) => s.classId === cls.id).length;
                const altName = lang === 'bn' ? cls.nameEn : cls.nameBn;
                return `
                  <tr>
                    <td class="col-nowrap">
                      <div class="acad-order-btns">
                        <span class="acad-order-num tabular-nums">${escapeHtml(formatNumber(idx + 1, numFmt))}</span>
                        <button type="button" class="btn btn-outline btn-icon btn-sm acad-mini-btn" data-move-class="${escapeHtml(cls.id)}" data-dir="up" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                        <button type="button" class="btn btn-outline btn-icon btn-sm acad-mini-btn" data-move-class="${escapeHtml(cls.id)}" data-dir="down" ${idx === filtered.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
                      </div>
                    </td>
                    <td>
                      <strong>${escapeHtml(displayEntityName(cls, lang))}</strong>
                      ${altName && altName !== displayEntityName(cls, lang) ? `<div class="acad-subtext">${escapeHtml(altName)}</div>` : ''}
                    </td>
                    <td class="col-mono">${escapeHtml(cls.code || '—')}</td>
                    <td class="col-nowrap">${escapeHtml(yearMap.get(cls.academicYearId) || L(lang, 'সকল বর্ষ', 'All years'))}</td>
                    <td class="col-num">${escapeHtml(formatNumber(secCount, numFmt))}</td>
                    <td class="col-num col-nowrap">
                      <div class="acad-row-actions">
                        <button type="button" class="btn btn-outline btn-sm" data-edit-class="${escapeHtml(cls.id)}">
                          ${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}
                        </button>
                        <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-class="${escapeHtml(cls.id)}">
                          ${escapeHtml(L(lang, 'মুছুন', 'Delete'))}
                        </button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;
}

function renderSectionsTab(snapshot, lang, numFmt) {
  const classMap = new Map(snapshot.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const filtered = snapshot.sections.filter((s) => !selectedClassFilter || s.classId === selectedClassFilter);

  return `
    <section class="card">
      <div class="card-header acad-card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'শাখা ব্যবস্থাপনা', 'Sections'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'প্রতিটি শ্রেণির জন্য আলাদা শাখা (যেমন: ক, খ / A, B), কক্ষ ও আসন সংখ্যা নির্ধারণ করুন।', 'Create class sections (e.g. A, B / ক, খ) with optional room and capacity.'))}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-section" ${snapshot.classes.length === 0 ? 'disabled' : ''}>
          + ${escapeHtml(L(lang, 'নতুন শাখা', 'Add Section'))}
        </button>
      </div>

      ${snapshot.classes.length === 0 ? `
        <div class="alert alert-info" role="status" style="margin-bottom: 14px;">
          <span class="alert-icon">${icon('info', 'icon-sm')}</span>
          <div class="alert-body">${escapeHtml(L(lang, 'শাখা যোগ করার আগে “শ্রেণি” ট্যাব থেকে অন্তত একটি শ্রেণি তৈরি করুন।', 'Create at least one class in the Classes tab before adding sections.'))}</div>
        </div>
      ` : `
        <div class="acad-toolbar">
          <div class="acad-filter-group">
            <label class="form-label" for="acad-class-filter">${escapeHtml(L(lang, 'শ্রেণি অনুযায়ী:', 'Filter by class:'))}</label>
            <select id="acad-class-filter" class="form-select acad-filter-select">
              <option value="">${escapeHtml(L(lang, 'সকল শ্রেণি', 'All classes'))}</option>
              ${snapshot.classes.map((c) => `
                <option value="${escapeHtml(c.id)}" ${selectedClassFilter === c.id ? 'selected' : ''}>
                  ${escapeHtml(displayEntityName(c, lang))}
                </option>
              `).join('')}
            </select>
          </div>
        </div>
      `}

      ${filtered.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('users')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো শাখা নেই', 'No sections added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'শ্রেণিভিত্তিক শাখা যোগ করলে শিক্ষার্থী ও ফলাফল পরিচালনা আরও সহজ হবে।', 'Adding sections helps organize students and exam results by class.'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'শাখার নাম', 'Section Name'))}</th>
                <th>${escapeHtml(L(lang, 'শ্রেণি', 'Class'))}</th>
                <th>${escapeHtml(L(lang, 'কক্ষ নং', 'Room'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'আসন সংখ্যা', 'Capacity'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'করণীয়', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((sec) => {
                const altName = lang === 'bn' ? sec.nameEn : sec.nameBn;
                return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(displayEntityName(sec, lang))}</strong>
                      ${altName && altName !== displayEntityName(sec, lang) ? `<div class="acad-subtext">${escapeHtml(altName)}</div>` : ''}
                    </td>
                    <td>${escapeHtml(classMap.get(sec.classId) || '—')}</td>
                    <td>${escapeHtml(sec.room || '—')}</td>
                    <td class="col-num">${sec.capacity ? escapeHtml(formatNumber(sec.capacity, numFmt)) : '—'}</td>
                    <td class="col-num col-nowrap">
                      <div class="acad-row-actions">
                        <button type="button" class="btn btn-outline btn-sm" data-edit-section="${escapeHtml(sec.id)}">
                          ${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}
                        </button>
                        <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-section="${escapeHtml(sec.id)}">
                          ${escapeHtml(L(lang, 'মুছুন', 'Delete'))}
                        </button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;
}

function renderGroupsTab(snapshot, lang) {
  const rows = snapshot.groups;
  const existingCodes = new Set(rows.map((g) => String(g.code || '').toUpperCase()));
  const availablePresets = GROUP_PRESETS.filter((p) => !existingCodes.has(p.code));

  return `
    <section class="card">
      <div class="card-header acad-card-header">
        <div>
          <h2 class="card-title">${escapeHtml(L(lang, 'বিভাগ / গ্রুপ ব্যবস্থাপনা', 'Groups / Streams'))}</h2>
          <p class="card-desc">${escapeHtml(L(lang, 'বিজ্ঞান, মানবিক, ব্যবসায় শিক্ষা অথবা মাদ্রাসা বিভাগ যুক্ত করুন।', 'Configure academic streams such as Science, Humanities, Business, or Madrasa divisions.'))}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-group">
          + ${escapeHtml(L(lang, 'নতুন বিভাগ', 'Add Group'))}
        </button>
      </div>

      ${availablePresets.length > 0 ? `
        <div class="acad-preset-box">
          <div class="acad-preset-label">${escapeHtml(L(lang, 'দ্রুত যোগ করুন (ঐচ্ছিক):', 'Quick add (optional):'))}</div>
          <div class="acad-preset-row">
            ${availablePresets.map((p) => `
              <button type="button" class="btn btn-outline btn-sm" data-preset-group="${escapeHtml(p.code)}">
                + ${escapeHtml(lang === 'bn' ? p.nameBn : p.nameEn)}
              </button>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${rows.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('bookOpen')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'কোনো বিভাগ যোগ করা হয়নি', 'No groups added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'উপরের বাটন অথবা “নতুন বিভাগ” ক্লিক করে আপনার প্রতিষ্ঠানের বিভাগ যুক্ত করুন।', 'Use "Add Group" or an optional quick-add button above to create your streams.'))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'বিভাগের নাম (বাংলা)', 'Name (Bengali)'))}</th>
                <th>${escapeHtml(L(lang, 'বিভাগের নাম (ইংরেজি)', 'Name (English)'))}</th>
                <th>${escapeHtml(L(lang, 'কোড', 'Code'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'করণীয়', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((grp) => `
                <tr>
                  <td><strong>${escapeHtml(grp.nameBn || '—')}</strong></td>
                  <td>${escapeHtml(grp.nameEn || '—')}</td>
                  <td class="col-mono">${escapeHtml(grp.code || '—')}</td>
                  <td class="col-num col-nowrap">
                    <div class="acad-row-actions">
                      <button type="button" class="btn btn-outline btn-sm" data-edit-group="${escapeHtml(grp.id)}">
                        ${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}
                      </button>
                      <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-delete-group="${escapeHtml(grp.id)}">
                        ${escapeHtml(L(lang, 'মুছুন', 'Delete'))}
                      </button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;
}

function openYearModal(container, existing = null) {
  const lang = getState().prefs.language;
  openModal({
    title: existing ? L(lang, 'শিক্ষাবর্ষ সম্পাদনা', 'Edit Academic Year') : L(lang, 'নতুন শিক্ষাবর্ষ যোগ করুন', 'Add Academic Year'),
    bodyHtml: `
      <form id="acad-year-form" class="stack-md">
        <div class="form-field">
          <label class="form-label" for="acad-year-name">${escapeHtml(L(lang, 'শিক্ষাবর্ষের নাম', 'Academic Year Name'))} <span class="form-required">*</span></label>
          <input id="acad-year-name" class="form-input" type="text" value="${escapeHtml(existing?.name || '')}" placeholder="2026 / 2026-2027" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="acad-year-status">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</label>
          <select id="acad-year-status" class="form-select">
            <option value="active" ${(existing?.status || 'active') === 'active' ? 'selected' : ''}>${escapeHtml(L(lang, 'চলমান', 'Active'))}</option>
            <option value="archived" ${existing?.status === 'archived' ? 'selected' : ''}>${escapeHtml(L(lang, 'সংরক্ষিত (আর্কাইভ)', 'Archived'))}</option>
          </select>
        </div>
        <label class="acad-check-row">
          <input type="checkbox" id="acad-year-current" ${existing?.isCurrent ? 'checked' : ''} />
          <span>${escapeHtml(L(lang, 'এটিকে বর্তমান সক্রিয় শিক্ষাবর্ষ হিসেবে সেট করুন', 'Set as current active academic year'))}</span>
        </label>
        <div id="acad-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="acad-year-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#acad-modal-error');
      root.querySelector('#acad-year-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const saved = await saveAcademicYear({
            id: existing?.id || null,
            name: root.querySelector('#acad-year-name')?.value,
            status: root.querySelector('#acad-year-status')?.value,
            isCurrent: root.querySelector('#acad-year-current')?.checked,
          });
          if (saved.isCurrent) setState({ currentYear: saved });
          close();
          showToast(L(lang, 'শিক্ষাবর্ষ সফলভাবে সংরক্ষণ হয়েছে।', 'Academic year saved.'), 'success');
          await renderAcademicSetupModule(container);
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

function openClassModal(container, snapshot, existing = null) {
  const lang = getState().prefs.language;
  const defaultYear = existing?.academicYearId ?? (selectedYearFilter || getState().currentYear?.id || '');
  openModal({
    title: existing ? L(lang, 'শ্রেণি সম্পাদনা', 'Edit Class') : L(lang, 'নতুন শ্রেণি যোগ করুন', 'Add Class'),
    bodyHtml: `
      <form id="acad-class-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="acad-cls-bn">${escapeHtml(L(lang, 'শ্রেণির নাম (বাংলা)', 'Class Name (Bengali)'))}</label>
            <input id="acad-cls-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || '')}" placeholder="যেমন: ৬ষ্ঠ শ্রেণি / দাখিল ৯ম" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-cls-en">${escapeHtml(L(lang, 'শ্রেণির নাম (ইংরেজি)', 'Class Name (English)'))}</label>
            <input id="acad-cls-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. Class 6 / Dakhil 9" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-cls-code">${escapeHtml(L(lang, 'কোড (ঐচ্ছিক)', 'Code (optional)'))}</label>
            <input id="acad-cls-code" class="form-input" type="text" value="${escapeHtml(existing?.code || '')}" placeholder="e.g. CLS-06" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-cls-order">${escapeHtml(L(lang, 'ক্রম নম্বর', 'Display Order'))}</label>
            <input id="acad-cls-order" class="form-input" type="number" min="1" value="${escapeHtml(String(existing?.order || snapshot.classes.length + 1))}" />
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="acad-cls-year">${escapeHtml(L(lang, 'শিক্ষাবর্ষ', 'Academic Year'))}</label>
            <select id="acad-cls-year" class="form-select">
              <option value="">${escapeHtml(L(lang, 'সকল শিক্ষাবর্ষে প্রযোজ্য', 'All academic years'))}</option>
              ${snapshot.academicYears.map((y) => `
                <option value="${escapeHtml(y.id)}" ${defaultYear === y.id ? 'selected' : ''}>${escapeHtml(y.name)}</option>
              `).join('')}
            </select>
          </div>
        </div>
        <div id="acad-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="acad-class-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#acad-modal-error');
      root.querySelector('#acad-class-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await saveClass({
            id: existing?.id || null,
            academicYearId: root.querySelector('#acad-cls-year')?.value,
            nameBn: root.querySelector('#acad-cls-bn')?.value,
            nameEn: root.querySelector('#acad-cls-en')?.value,
            code: root.querySelector('#acad-cls-code')?.value,
            order: root.querySelector('#acad-cls-order')?.value,
          });
          close();
          showToast(L(lang, 'শ্রেণি সফলভাবে সংরক্ষণ হয়েছে।', 'Class saved.'), 'success');
          await renderAcademicSetupModule(container);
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

function openSectionModal(container, snapshot, existing = null) {
  const lang = getState().prefs.language;
  const defaultClass = existing?.classId || selectedClassFilter || snapshot.classes[0]?.id || '';
  openModal({
    title: existing ? L(lang, 'শাখা সম্পাদনা', 'Edit Section') : L(lang, 'নতুন শাখা যোগ করুন', 'Add Section'),
    bodyHtml: `
      <form id="acad-sec-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field is-full">
            <label class="form-label" for="acad-sec-class">${escapeHtml(L(lang, 'শ্রেণি নির্বাচন করুন', 'Select Class'))} <span class="form-required">*</span></label>
            <select id="acad-sec-class" class="form-select" required>
              ${snapshot.classes.map((c) => `
                <option value="${escapeHtml(c.id)}" ${defaultClass === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>
              `).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-sec-bn">${escapeHtml(L(lang, 'শাখার নাম (বাংলা)', 'Section Name (Bengali)'))}</label>
            <input id="acad-sec-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || '')}" placeholder="যেমন: ক / পদ্মা" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-sec-en">${escapeHtml(L(lang, 'শাখার নাম (ইংরেজি)', 'Section Name (English)'))}</label>
            <input id="acad-sec-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. A / Padma" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-sec-room">${escapeHtml(L(lang, 'কক্ষ নম্বর (ঐচ্ছিক)', 'Room (optional)'))}</label>
            <input id="acad-sec-room" class="form-input" type="text" value="${escapeHtml(existing?.room || '')}" placeholder="e.g. 201" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-sec-cap">${escapeHtml(L(lang, 'আসন সংখ্যা (ঐচ্ছিক)', 'Capacity (optional)'))}</label>
            <input id="acad-sec-cap" class="form-input" type="number" min="1" value="${escapeHtml(existing?.capacity ? String(existing.capacity) : '')}" placeholder="e.g. 50" />
          </div>
        </div>
        <div id="acad-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="acad-sec-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#acad-modal-error');
      root.querySelector('#acad-sec-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await saveSection({
            id: existing?.id || null,
            classId: root.querySelector('#acad-sec-class')?.value,
            nameBn: root.querySelector('#acad-sec-bn')?.value,
            nameEn: root.querySelector('#acad-sec-en')?.value,
            room: root.querySelector('#acad-sec-room')?.value,
            capacity: root.querySelector('#acad-sec-cap')?.value,
          });
          close();
          showToast(L(lang, 'শাখা সফলভাবে সংরক্ষণ হয়েছে।', 'Section saved.'), 'success');
          await renderAcademicSetupModule(container);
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

function openGroupModal(container, existing = null) {
  const lang = getState().prefs.language;
  openModal({
    title: existing ? L(lang, 'বিভাগ সম্পাদনা', 'Edit Group') : L(lang, 'নতুন বিভাগ যোগ করুন', 'Add Group / Stream'),
    bodyHtml: `
      <form id="acad-grp-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="acad-grp-bn">${escapeHtml(L(lang, 'বিভাগের নাম (বাংলা)', 'Group Name (Bengali)'))}</label>
            <input id="acad-grp-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || '')}" placeholder="যেমন: বিজ্ঞান" />
          </div>
          <div class="form-field">
            <label class="form-label" for="acad-grp-en">${escapeHtml(L(lang, 'বিভাগের নাম (ইংরেজি)', 'Group Name (English)'))}</label>
            <input id="acad-grp-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. Science" />
          </div>
          <div class="form-field is-full">
            <label class="form-label" for="acad-grp-code">${escapeHtml(L(lang, 'সংক্ষিপ্ত কোড (ঐচ্ছিক)', 'Short Code (optional)'))}</label>
            <input id="acad-grp-code" class="form-input" type="text" value="${escapeHtml(existing?.code || '')}" placeholder="e.g. SCI" />
          </div>
        </div>
        <div id="acad-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="acad-grp-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#acad-modal-error');
      root.querySelector('#acad-grp-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await saveGroup({
            id: existing?.id || null,
            nameBn: root.querySelector('#acad-grp-bn')?.value,
            nameEn: root.querySelector('#acad-grp-en')?.value,
            code: root.querySelector('#acad-grp-code')?.value,
          });
          close();
          showToast(L(lang, 'বিভাগ সফলভাবে সংরক্ষণ হয়েছে।', 'Group saved.'), 'success');
          await renderAcademicSetupModule(container);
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

function bindAcademicEvents(container, snapshot) {
  const lang = getState().prefs.language;

  container.querySelectorAll('[data-acad-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-acad-tab');
      renderAcademicView(container, snapshot);
    });
  });

  // Filters
  container.querySelector('#acad-year-filter')?.addEventListener('change', (e) => {
    selectedYearFilter = e.target.value;
    renderAcademicView(container, snapshot);
  });

  container.querySelector('#acad-class-filter')?.addEventListener('change', (e) => {
    selectedClassFilter = e.target.value;
    renderAcademicView(container, snapshot);
  });

  // Academic Year actions
  container.querySelector('#btn-add-year')?.addEventListener('click', () => openYearModal(container, null));
  container.querySelectorAll('[data-edit-year]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = snapshot.academicYears.find((y) => y.id === btn.getAttribute('data-edit-year'));
      if (item) openYearModal(container, item);
    });
  });
  container.querySelectorAll('[data-activate-year]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const updated = await setActiveAcademicYear(btn.getAttribute('data-activate-year'));
        setState({ currentYear: updated });
        showToast(L(lang, `সক্রিয় শিক্ষাবর্ষ “${updated.name}” সেট হয়েছে।`, `Active year set to "${updated.name}".`), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
  container.querySelectorAll('[data-delete-year]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'শিক্ষাবর্ষ মুছে ফেলুন', 'Delete Academic Year'),
        message: L(lang, 'আপনি কি নিশ্চিতভাবে এই শিক্ষাবর্ষটি মুছে ফেলতে চান?', 'Are you sure you want to delete this academic year?'),
        confirmLabel: L(lang, 'মুছুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteAcademicYear(btn.getAttribute('data-delete-year'));
        showToast(L(lang, 'শিক্ষাবর্ষ মুছে ফেলা হয়েছে।', 'Academic year deleted.'), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  // Class actions
  container.querySelector('#btn-add-class')?.addEventListener('click', () => openClassModal(container, snapshot, null));
  container.querySelectorAll('[data-edit-class]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = snapshot.classes.find((c) => c.id === btn.getAttribute('data-edit-class'));
      if (item) openClassModal(container, snapshot, item);
    });
  });
  container.querySelectorAll('[data-move-class]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await reorderClass(btn.getAttribute('data-move-class'), btn.getAttribute('data-dir'), selectedYearFilter);
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
  container.querySelectorAll('[data-delete-class]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'শ্রেণি মুছে ফেলুন', 'Delete Class'),
        message: L(lang, 'আপনি কি নিশ্চিতভাবে এই শ্রেণিটি মুছে ফেলতে চান?', 'Are you sure you want to delete this class?'),
        confirmLabel: L(lang, 'মুছুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteClass(btn.getAttribute('data-delete-class'));
        showToast(L(lang, 'শ্রেণি মুছে ফেলা হয়েছে।', 'Class deleted.'), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  // Section actions
  container.querySelector('#btn-add-section')?.addEventListener('click', () => openSectionModal(container, snapshot, null));
  container.querySelectorAll('[data-edit-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = snapshot.sections.find((s) => s.id === btn.getAttribute('data-edit-section'));
      if (item) openSectionModal(container, snapshot, item);
    });
  });
  container.querySelectorAll('[data-delete-section]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'শাখা মুছে ফেলুন', 'Delete Section'),
        message: L(lang, 'আপনি কি নিশ্চিতভাবে এই শাখাটি মুছে ফেলতে চান?', 'Are you sure you want to delete this section?'),
        confirmLabel: L(lang, 'মুছুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteSection(btn.getAttribute('data-delete-section'));
        showToast(L(lang, 'শাখা মুছে ফেলা হয়েছে।', 'Section deleted.'), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  // Group actions
  container.querySelector('#btn-add-group')?.addEventListener('click', () => openGroupModal(container, null));
  container.querySelectorAll('[data-preset-group]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.getAttribute('data-preset-group');
      const preset = GROUP_PRESETS.find((p) => p.code === code);
      if (!preset) return;
      try {
        await saveGroup(preset);
        showToast(L(lang, `“${preset.nameBn}” বিভাগ যোগ করা হয়েছে।`, `Group "${preset.nameEn}" added.`), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
  container.querySelectorAll('[data-edit-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = snapshot.groups.find((g) => g.id === btn.getAttribute('data-edit-group'));
      if (item) openGroupModal(container, item);
    });
  });
  container.querySelectorAll('[data-delete-group]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: L(lang, 'বিভাগ মুছে ফেলুন', 'Delete Group'),
        message: L(lang, 'আপনি কি নিশ্চিতভাবে এই বিভাগটি মুছে ফেলতে চান?', 'Are you sure you want to delete this group?'),
        confirmLabel: L(lang, 'মুছুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteGroup(btn.getAttribute('data-delete-group'));
        showToast(L(lang, 'বিভাগ মুছে ফেলা হয়েছে।', 'Group deleted.'), 'success');
        await renderAcademicSetupModule(container);
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
}

function renderAcademicView(container, snapshot) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  const tabs = [
    { id: 'years', iconName: 'calendar', label: L(lang, 'শিক্ষাবর্ষ', 'Academic Years') },
    { id: 'classes', iconName: 'layers', label: L(lang, 'শ্রেণি', 'Classes') },
    { id: 'sections', iconName: 'users', label: L(lang, 'শাখা', 'Sections') },
    { id: 'groups', iconName: 'bookOpen', label: L(lang, 'বিভাগ / গ্রুপ', 'Groups') },
  ];

  let tabContent = '';
  if (activeTab === 'classes') tabContent = renderClassesTab(snapshot, lang, numFmt);
  else if (activeTab === 'sections') tabContent = renderSectionsTab(snapshot, lang, numFmt);
  else if (activeTab === 'groups') tabContent = renderGroupsTab(snapshot, lang);
  else tabContent = renderYearsTab(snapshot, lang, numFmt, prefs);

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(L(lang, 'একাডেমিক সেটআপ', 'Academic Setup'))}</h1>
        <p class="page-subtitle">${escapeHtml(L(lang, 'শিক্ষাবর্ষ, শ্রেণি, শাখা এবং বিভাগ (গ্রুপ) সরাসরি লোকাল SmartEduDB-তে পরিচালনা করুন।', 'Manage academic years, classes, sections, and groups locally in SmartEduDB.'))}</p>
      </div>
    </div>

    ${renderSummaryStrip(snapshot, lang, numFmt)}

    <div class="acad-tabs" role="tablist" aria-label="${escapeHtml(L(lang, 'একাডেমিক সেটআপ বিভাগসমূহ', 'Academic setup tabs'))}">
      ${tabs.map((tab) => `
        <button
          type="button"
          role="tab"
          aria-selected="${activeTab === tab.id}"
          class="acad-tab ${activeTab === tab.id ? 'is-active' : ''}"
          data-acad-tab="${tab.id}"
        >
          ${icon(tab.iconName, 'icon-sm')}
          <span>${escapeHtml(tab.label)}</span>
        </button>
      `).join('')}
    </div>

    ${tabContent}
  `;

  bindAcademicEvents(container, snapshot);
}

export async function renderAcademicSetupModule(container) {
  cachedSnapshot = await loadAcademicSnapshot();
  renderAcademicView(container, cachedSnapshot);
}
