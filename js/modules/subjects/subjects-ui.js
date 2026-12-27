/**
 * Smart Edu — Subjects Management Module UI
 * Bilingual master catalog for compulsory, group-based, and optional (4th) subjects,
 * with Written/MCQ/Practical breakdowns, Hifz merit rules, optional class/group scope,
 * reordering, School/Madrasa preset templates, and safe link-aware deletion.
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
import { parseMarkInput } from '../marks/marks-service.js';
import {
  SUBJECT_TYPES,
  SUBJECT_PRESETS,
  getSubjectTypeLabel,
  computeSubjectStats,
  loadSubjectsWorkspace,
  saveSubject,
  duplicateSubject,
  reorderSubject,
  applySubjectPreset,
  deleteSubject,
} from './subjects-service.js';

let searchQuery = '';
let filterClassId = '';
let filterGroupId = '';
let filterType = '';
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

function formatSplit(sub, lang, numFmt) {
  const parts = [];
  if (Number(sub.writtenFull) > 0) parts.push(`${L(lang, 'লিখিত', 'W')} ${formatNumber(sub.writtenFull, numFmt)}`);
  if (Number(sub.mcqFull) > 0) parts.push(`MCQ ${formatNumber(sub.mcqFull, numFmt)}`);
  if (Number(sub.practicalFull) > 0) parts.push(`${L(lang, 'ব্যব.', 'P')} ${formatNumber(sub.practicalFull, numFmt)}`);
  return parts.length > 0 ? parts.join(' · ') : L(lang, 'সরাসরি মোট নম্বর', 'Direct total');
}

function typeBadgeClass(typeId) {
  if (typeId === 'optional') return 'is-optional';
  if (typeId === 'group') return 'is-group';
  return 'is-compulsory';
}

function renderKpiStrip(stats, lang, numFmt) {
  const cards = [
    { label: L(lang, 'মোট বিষয়', 'Total Subjects'), value: stats.total, iconName: 'bookOpen', tone: 'kpi-tone-navy', meta: L(lang, 'সকল শ্রেণি ও বিভাগ', 'Master catalog') },
    { label: L(lang, 'আবশ্যিক', 'Compulsory'), value: stats.compulsory, iconName: 'checkCircle', tone: 'kpi-tone-blue', meta: L(lang, 'সাধারণ বাধ্যতামূলক', 'Core subjects') },
    { label: L(lang, 'বিভাগভিত্তিক', 'Group-based'), value: stats.groupCount, iconName: 'layers', tone: 'kpi-tone-gold', meta: L(lang, 'বিজ্ঞান/মানবিক/ব্যবসায়', 'Track specific') },
    { label: L(lang, 'ঐচ্ছিক / হিফজ বাদ', 'Optional / Hifz Excl.'), value: stats.optionalCount, iconName: 'award', tone: 'kpi-tone-green', meta: L(lang, `হিফজ বাদ: ${formatNumber(stats.hifzExcluded, numFmt)}`, `Hifz excl: ${formatNumber(stats.hifzExcluded, numFmt)}`) },
  ];

  return `
    <div class="mk-kpi-grid">
      ${cards.map((c) => `
        <div class="exam-kpi-card ${c.tone}">
          <div class="exam-kpi-top">
            <span class="exam-kpi-label">${escapeHtml(c.label)}</span>
            <span class="kpi-icon">${icon(c.iconName, 'icon-sm')}</span>
          </div>
          <div class="exam-kpi-value tabular-nums">${escapeHtml(formatNumber(c.value, numFmt))}</div>
          <div class="exam-kpi-meta">${escapeHtml(c.meta)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function openPresetModal(container, ws) {
  const lang = getState().prefs.language;
  const presets = Object.values(SUBJECT_PRESETS);

  openModal({
    title: L(lang, 'দ্রুত বিষয় টেমপ্লেট যোগ করুন', 'Apply Subject Preset'),
    maxWidth: '540px',
    bodyHtml: `
      <form id="sub-preset-form" class="stack-md">
        <p style="margin:0;font-size:0.875rem;color:var(--text-muted);">
          ${escapeHtml(L(lang, 'নিচের তালিকা থেকে যেকোনো একটি টেমপ্লেট নির্বাচন করুন। ইতিমধ্যে থাকা বিষয়গুলো স্বয়ংক্রিয়ভাবে বাদ দেওয়া হবে।', 'Choose a template to quickly add standard subjects. Existing subjects are automatically skipped.'))}
        </p>

        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="sp-class">${escapeHtml(L(lang, 'কোন শ্রেণিতে? (ঐচ্ছিক)', 'Target Class (optional)'))}</label>
            <select id="sp-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল শ্রেণি —', '— All Classes —'))}</option>
              ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="sp-group">${escapeHtml(L(lang, 'বিভাগ (ঐচ্ছিক)', 'Group (optional)'))}</label>
            <select id="sp-group" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল বিভাগ —', '— All Groups —'))}</option>
              ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="sub-preset-list">
          ${presets.map((p, idx) => `
            <label class="sub-preset-card">
              <input type="radio" name="presetId" value="${escapeHtml(p.id)}" ${idx === 0 ? 'checked' : ''} />
              <div>
                <div class="sub-preset-title">${escapeHtml(lang === 'bn' ? p.titleBn : p.titleEn)}</div>
                <div class="sub-preset-desc">${escapeHtml(p.items.map((i) => (lang === 'bn' ? i.nameBn : i.nameEn)).join(', '))}</div>
              </div>
            </label>
          `).join('')}
        </div>

        <div id="sp-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="sub-preset-form" class="btn btn-primary">${escapeHtml(L(lang, 'বিষয়গুলো যোগ করুন', 'Add Template Subjects'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#sp-error');
      root.querySelector('#sub-preset-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.hidden = true;
        const selected = root.querySelector('input[name="presetId"]:checked')?.value;
        try {
          const res = await applySubjectPreset(selected, {
            classId: root.querySelector('#sp-class')?.value || '',
            groupId: root.querySelector('#sp-group')?.value || '',
          });
          close();
          showToast(
            L(
              lang,
              `${res.added}টি বিষয় যোগ হয়েছে${res.skipped ? ` (${res.skipped}টি আগে থেকেই ছিল)` : ''}।`,
              `Added ${res.added} subject(s)${res.skipped ? ` (${res.skipped} already existed)` : ''}.`,
            ),
            'success',
          );
          await renderSubjectsModuleView(container, { reloadDb: true });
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

function openSubjectModal(container, ws, existing = null) {
  const lang = getState().prefs.language;

  openModal({
    title: existing ? L(lang, 'বিষয় সম্পাদনা করুন', 'Edit Subject') : L(lang, 'নতুন বিষয় যোগ করুন', 'Add New Subject'),
    maxWidth: '640px',
    bodyHtml: `
      <form id="sub-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="sub-name-bn">${escapeHtml(L(lang, 'বিষয়ের নাম (বাংলা)', 'Subject Name (Bengali)'))} <span class="form-required">*</span></label>
            <input id="sub-name-bn" class="form-input" type="text" value="${escapeHtml(existing?.nameBn || existing?.name || '')}" placeholder="যেমন: বাংলা ১ম পত্র" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-name-en">${escapeHtml(L(lang, 'নাম (ইংরেজি, ঐচ্ছিক)', 'Name (English, optional)'))}</label>
            <input id="sub-name-en" class="form-input" type="text" value="${escapeHtml(existing?.nameEn || '')}" placeholder="e.g. Bangla 1st Paper" />
          </div>

          <div class="form-field">
            <label class="form-label" for="sub-code">${escapeHtml(L(lang, 'বিষয় কোড (ঐচ্ছিক)', 'Subject Code (optional)'))}</label>
            <input id="sub-code" class="form-input" type="text" value="${escapeHtml(existing?.code || '')}" placeholder="e.g. 101" />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-type">${escapeHtml(L(lang, 'বিষয়ের ধরন', 'Subject Type'))}</label>
            <select id="sub-type" class="form-select">
              ${SUBJECT_TYPES.map((t) => `
                <option value="${escapeHtml(t.id)}" ${(existing?.subjectType || 'compulsory') === t.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? t.bn : t.en)}</option>
              `).join('')}
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="sub-class">${escapeHtml(L(lang, 'শ্রেণি (ঐচ্ছিক)', 'Class (optional)'))}</label>
            <select id="sub-class" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল শ্রেণিতে প্রযোজ্য —', '— Available for all classes —'))}</option>
              ${ws.classes.map((c) => `
                <option value="${escapeHtml(c.id)}" ${existing?.classId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>
              `).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-group">${escapeHtml(L(lang, 'বিভাগ (ঐচ্ছিক)', 'Group (optional)'))}</label>
            <select id="sub-group" class="form-select">
              <option value="">${escapeHtml(L(lang, '— সকল বিভাগ —', '— All Groups —'))}</option>
              ${ws.groups.map((g) => `
                <option value="${escapeHtml(g.id)}" ${existing?.groupId === g.id ? 'selected' : ''}>${escapeHtml(displayEntityName(g, lang))}</option>
              `).join('')}
            </select>
          </div>

          <div class="form-field is-full">
            <span class="form-label">${escapeHtml(L(lang, 'দ্রুত পূর্ণমান নির্বাচন:', 'Quick full marks:'))}</span>
            <div class="row-wrap">
              ${[50, 100, 150, 200].map((v) => `
                <button type="button" class="btn btn-outline btn-sm" data-sub-quick="${v}">${v}</button>
              `).join('')}
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="sub-full">${escapeHtml(L(lang, 'পূর্ণমান', 'Full Marks'))} <span class="form-required">*</span></label>
            <input id="sub-full" class="form-input" type="text" inputmode="decimal" value="${escapeHtml(String(existing?.fullMarks ?? 100))}" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-pass">${escapeHtml(L(lang, 'পাস নম্বর', 'Pass Marks'))} <span class="form-required">*</span></label>
            <input id="sub-pass" class="form-input" type="text" inputmode="decimal" value="${escapeHtml(String(existing?.passMarks ?? 33))}" required />
          </div>

          <div class="form-field">
            <label class="form-label" for="sub-written">${escapeHtml(L(lang, 'লিখিত (ঐচ্ছিক)', 'Written (optional)'))}</label>
            <input id="sub-written" class="form-input" type="text" inputmode="decimal" value="${escapeHtml(existing?.writtenFull !== null && existing?.writtenFull !== undefined ? String(existing.writtenFull) : '')}" placeholder="e.g. 70" />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-mcq">${escapeHtml(L(lang, 'MCQ / বহুনির্বাচনি (ঐচ্ছিক)', 'MCQ (optional)'))}</label>
            <input id="sub-mcq" class="form-input" type="text" inputmode="decimal" value="${escapeHtml(existing?.mcqFull !== null && existing?.mcqFull !== undefined ? String(existing.mcqFull) : '')}" placeholder="e.g. 30" />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-practical">${escapeHtml(L(lang, 'ব্যবহারিক (ঐচ্ছিক)', 'Practical (optional)'))}</label>
            <input id="sub-practical" class="form-input" type="text" inputmode="decimal" value="${escapeHtml(existing?.practicalFull !== null && existing?.practicalFull !== undefined ? String(existing.practicalFull) : '')}" placeholder="e.g. 25" />
          </div>
          <div class="form-field">
            <label class="form-label" for="sub-status">${escapeHtml(L(lang, 'অবস্থা', 'Status'))}</label>
            <select id="sub-status" class="form-select">
              <option value="active" ${(existing?.status || 'active') === 'active' ? 'selected' : ''}>${escapeHtml(L(lang, 'সক্রিয়', 'Active'))}</option>
              <option value="inactive" ${existing?.status === 'inactive' ? 'selected' : ''}>${escapeHtml(L(lang, 'নিষ্ক্রিয়', 'Inactive'))}</option>
            </select>
          </div>

          <div class="form-field is-full">
            <div id="sub-split-hint" class="grading-scale-preview"></div>
          </div>

          <div class="form-field is-full">
            <label class="form-label" for="sub-hifz">${escapeHtml(L(lang, 'হিফজ মেধাক্রম নিয়ম (ঐচ্ছিক)', 'Hifz Merit Ranking Rule (optional)'))}</label>
            <select id="sub-hifz" class="form-select">
              <option value="" ${!existing?.hifz ? 'selected' : ''}>${escapeHtml(L(lang, 'সাধারণ বিষয় (গণনায় থাকবে)', 'Normal subject (counted)'))}</option>
              <option value="YES" ${existing?.hifz === 'YES' ? 'selected' : ''}>YES — ${escapeHtml(L(lang, 'হিফজ বিষয় (গণনায় থাকবে)', 'Hifz subject (counted)'))}</option>
              <option value="NO" ${existing?.hifz === 'NO' ? 'selected' : ''}>NO — ${escapeHtml(L(lang, 'মোট, গড়, GPA ও মেধাক্রম থেকে বাদ যাবে', 'Excluded from total, GPA & merit rank'))}</option>
            </select>
          </div>
        </div>
        <div id="sub-modal-error" class="form-error" hidden></div>
      </form>
    `,
    actionsHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বাতিল', 'Cancel'))}</button>
      <button type="submit" form="sub-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Subject'))}</button>
    `,
    onMount: (root, close) => {
      const errEl = root.querySelector('#sub-modal-error');
      const fullEl = root.querySelector('#sub-full');
      const passEl = root.querySelector('#sub-pass');
      const wEl = root.querySelector('#sub-written');
      const mEl = root.querySelector('#sub-mcq');
      const pEl = root.querySelector('#sub-practical');
      const hintEl = root.querySelector('#sub-split-hint');

      const updateSplitHint = () => {
        if (!hintEl) return;
        const full = parseMarkInput(fullEl?.value);
        const w = parseMarkInput(wEl?.value);
        const m = parseMarkInput(mEl?.value);
        const p = parseMarkInput(pEl?.value);
        const sum = (Number.isFinite(w) ? w : 0) + (Number.isFinite(m) ? m : 0) + (Number.isFinite(p) ? p : 0);
        if (sum === 0) {
          hintEl.textContent = L(lang, 'লিখিত/MCQ/ব্যবহারিক ফাঁকা রাখলে সরাসরি পূর্ণমান অনুযায়ী নম্বর এন্ট্রি হবে।', 'Leave components blank for direct total mark entry.');
          hintEl.style.color = '';
          return;
        }
        if (Number.isFinite(full) && sum > full) {
          hintEl.textContent = L(lang, `সতর্কতা: লিখিত + MCQ + ব্যবহারিক (${sum}) পূর্ণমানের (${full}) বেশি হয়ে গেছে।`, `Warning: Component sum (${sum}) exceeds full marks (${full}).`);
          hintEl.style.color = 'var(--color-danger)';
        } else {
          hintEl.textContent = L(lang, `মানবণ্টন যোগফল: ${sum} / ${Number.isFinite(full) ? full : '—'}`, `Component total: ${sum} / ${Number.isFinite(full) ? full : '—'}`);
          hintEl.style.color = 'var(--color-success)';
        }
      };

      [fullEl, wEl, mEl, pEl].forEach((el) => el?.addEventListener('input', updateSplitHint));
      updateSplitHint();

      root.querySelectorAll('[data-sub-quick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = Number(btn.getAttribute('data-sub-quick'));
          if (fullEl) fullEl.value = String(val);
          if (passEl) passEl.value = String(Math.round(val * 0.33));
          updateSplitHint();
        });
      });

      root.querySelector('#sub-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.hidden = true;
        try {
          await saveSubject({
            id: existing?.id || null,
            nameBn: root.querySelector('#sub-name-bn')?.value,
            nameEn: root.querySelector('#sub-name-en')?.value,
            code: root.querySelector('#sub-code')?.value,
            subjectType: root.querySelector('#sub-type')?.value,
            classId: root.querySelector('#sub-class')?.value,
            groupId: root.querySelector('#sub-group')?.value,
            fullMarks: fullEl?.value,
            passMarks: passEl?.value,
            writtenFull: wEl?.value,
            mcqFull: mEl?.value,
            practicalFull: pEl?.value,
            hifz: root.querySelector('#sub-hifz')?.value,
            status: root.querySelector('#sub-status')?.value,
            order: existing?.order || null,
          });
          close();
          showToast(L(lang, 'বিষয়ের তথ্য সফলভাবে সংরক্ষণ হয়েছে।', 'Subject saved.'), 'success');
          await renderSubjectsModuleView(container, { reloadDb: true });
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

function renderListBody(container, ws) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const classMap = new Map(ws.classes.map((c) => [c.id, displayEntityName(c, lang)]));
  const groupMap = new Map(ws.groups.map((g) => [g.id, displayEntityName(g, lang)]));

  const linkCountMap = new Map();
  for (const es of ws.examSubjects) {
    if (!es.subjectId) continue;
    linkCountMap.set(es.subjectId, (linkCountMap.get(es.subjectId) || 0) + 1);
  }

  const q = searchQuery.trim().toLowerCase();
  const filtered = ws.subjects.filter((s) => {
    if (filterClassId === '__global__' && s.classId) return false;
    if (filterClassId && filterClassId !== '__global__' && s.classId !== filterClassId) return false;
    if (filterGroupId && s.groupId !== filterGroupId) return false;
    if (filterType && (s.subjectType || 'compulsory') !== filterType) return false;
    if (q) {
      const hay = `${s.nameBn || ''} ${s.nameEn || ''} ${s.name || ''} ${s.code || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const host = container.querySelector('#sub-list-host');
  if (!host) return;

  if (ws.subjects.length === 0) {
    host.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-icon">${icon('bookOpen')}</div>
          <div class="empty-state-title">${escapeHtml(L(lang, 'এখনো কোনো বিষয় যোগ করা হয়নি', 'No subjects added yet'))}</div>
          <div class="empty-state-desc">${escapeHtml(L(lang, 'একটি করে নতুন বিষয় যোগ করুন অথবা সাধারণ স্কুল / মাদ্রাসা টেমপ্লেট থেকে এক ক্লিকেই বিষয় তালিকা তৈরি করুন।', 'Add subjects one by one or load a standard School/Madrasa preset template in one click.'))}</div>
          <div class="row-wrap" style="justify-content:center;">
            <button type="button" class="btn btn-outline" id="sub-empty-preset">${icon('layers', 'icon-sm')} ${escapeHtml(L(lang, 'দ্রুত টেমপ্লেট', 'Use Preset Template'))}</button>
            <button type="button" class="btn btn-primary" id="sub-empty-add">+ ${escapeHtml(L(lang, 'নতুন বিষয়', 'Add Subject'))}</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector('#sub-empty-preset')?.addEventListener('click', () => openPresetModal(container, ws));
    host.querySelector('#sub-empty-add')?.addEventListener('click', () => openSubjectModal(container, ws, null));
    return;
  }

  host.innerHTML = `
    <div class="card mk-grid-card">
      <div class="mk-toolbar">
        <div class="mk-search-wrap">
          <input id="sub-search" class="form-input mk-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(L(lang, 'বিষয়ের নাম বা কোড খুঁজুন...', 'Search by name or code...'))}" />
        </div>
        ${ws.classes.length > 0 ? `
          <select id="sub-filter-class" class="form-select sub-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল শ্রেণি', 'All Classes'))}</option>
            <option value="__global__" ${filterClassId === '__global__' ? 'selected' : ''}>${escapeHtml(L(lang, 'সাধারণ (শ্রেণিহীন)', 'Global (No Class)'))}</option>
            ${ws.classes.map((c) => `<option value="${escapeHtml(c.id)}" ${filterClassId === c.id ? 'selected' : ''}>${escapeHtml(displayEntityName(c, lang))}</option>`).join('')}
          </select>
        ` : ''}
        ${ws.groups.length > 0 ? `
          <select id="sub-filter-group" class="form-select sub-filter-select">
            <option value="">${escapeHtml(L(lang, 'সকল বিভাগ', 'All Groups'))}</option>
            ${ws.groups.map((g) => `<option value="${escapeHtml(g.id)}" ${filterGroupId === g.id ? 'selected' : ''}>${escapeHtml(displayEntityName(g, lang))}</option>`).join('')}
          </select>
        ` : ''}
        <select id="sub-filter-type" class="form-select sub-filter-select">
          <option value="">${escapeHtml(L(lang, 'সকল ধরন', 'All Types'))}</option>
          ${SUBJECT_TYPES.map((t) => `<option value="${escapeHtml(t.id)}" ${filterType === t.id ? 'selected' : ''}>${escapeHtml(lang === 'bn' ? t.bn : t.en)}</option>`).join('')}
        </select>
      </div>

      ${filtered.length === 0 ? `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-title">${escapeHtml(L(lang, 'এই ফিল্টারে কোনো বিষয় পাওয়া যায়নি', 'No subjects match this filter'))}</div>
        </div>
      ` : `
        <div class="table-wrap mk-table-wrap">
          <table class="data-table sub-table">
            <thead>
              <tr>
                <th class="col-center" style="width:86px;">${escapeHtml(L(lang, 'ক্রম', 'Order'))}</th>
                <th>${escapeHtml(L(lang, 'বিষয়ের নাম ও কোড', 'Subject & Code'))}</th>
                <th>${escapeHtml(L(lang, 'শ্রেণি ও বিভাগ', 'Class / Group'))}</th>
                <th>${escapeHtml(L(lang, 'ধরন', 'Type'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'পূর্ণ / পাস', 'Full / Pass'))}</th>
                <th>${escapeHtml(L(lang, 'মানবণ্টন', 'Breakdown'))}</th>
                <th class="col-center">${escapeHtml(L(lang, 'পরীক্ষা', 'Exams'))}</th>
                <th class="col-num">${escapeHtml(L(lang, 'অ্যাকশন', 'Actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((s) => {
                const globalIdx = ws.subjects.findIndex((x) => x.id === s.id);
                const linkedCount = linkCountMap.get(s.id) || 0;
                const clsLabel = s.classId ? (classMap.get(s.classId) || '—') : L(lang, 'সকল শ্রেণি', 'All Classes');
                const grpLabel = s.groupId ? (groupMap.get(s.groupId) || '') : '';
                const isHifzNo = String(s.hifz || '').toUpperCase() === 'NO';
                return `
                  <tr class="${s.status === 'inactive' ? 'is-exempt-row' : ''}">
                    <td class="col-center">
                      <div class="acad-order-btns">
                        <button type="button" class="btn btn-outline btn-sm acad-mini-btn" data-sub-move="up" data-id="${escapeHtml(s.id)}" ${globalIdx === 0 ? 'disabled' : ''} title="Move up">↑</button>
                        <button type="button" class="btn btn-outline btn-sm acad-mini-btn" data-sub-move="down" data-id="${escapeHtml(s.id)}" ${globalIdx === ws.subjects.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
                      </div>
                    </td>
                    <td>
                      <div class="mk-student-name">
                        ${escapeHtml(displayEntityName(s, lang))}
                        ${s.code ? `<span class="sub-code-tag">${escapeHtml(s.code)}</span>` : ''}
                        ${isHifzNo ? `<span class="mk-pill is-exempt" style="margin-left:4px;">${escapeHtml(L(lang, 'হিফজ বাদ', 'Hifz Excl.'))}</span>` : ''}
                        ${s.status === 'inactive' ? `<span class="mk-pill is-pending" style="margin-left:4px;">${escapeHtml(L(lang, 'নিষ্ক্রিয়', 'Inactive'))}</span>` : ''}
                      </div>
                      ${lang === 'bn' && s.nameEn ? `<div class="acad-subtext">${escapeHtml(s.nameEn)}</div>` : (lang === 'en' && s.nameBn ? `<div class="acad-subtext">${escapeHtml(s.nameBn)}</div>` : '')}
                    </td>
                    <td>
                      <div>${escapeHtml(clsLabel)}</div>
                      ${grpLabel ? `<div class="acad-subtext">${escapeHtml(grpLabel)}</div>` : ''}
                    </td>
                    <td>
                      <span class="sub-type-pill ${typeBadgeClass(s.subjectType)}">${escapeHtml(getSubjectTypeLabel(s.subjectType || 'compulsory', lang))}</span>
                    </td>
                    <td class="col-num tabular-nums">
                      <strong>${escapeHtml(formatNumber(s.fullMarks, numFmt))}</strong> / ${escapeHtml(formatNumber(s.passMarks, numFmt))}
                    </td>
                    <td class="acad-subtext tabular-nums">${escapeHtml(formatSplit(s, lang, numFmt))}</td>
                    <td class="col-center tabular-nums">${escapeHtml(formatNumber(linkedCount, numFmt))}</td>
                    <td class="col-num">
                      <div class="acad-row-actions" style="justify-content:flex-end;">
                        <button type="button" class="btn btn-outline btn-sm acad-mini-btn" data-sub-copy="${escapeHtml(s.id)}" title="${escapeHtml(L(lang, 'কপি', 'Duplicate'))}">⧉</button>
                        <button type="button" class="btn btn-outline btn-sm" data-sub-edit="${escapeHtml(s.id)}">${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}</button>
                        <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-sub-del="${escapeHtml(s.id)}">${escapeHtml(L(lang, 'মুছুন', 'Delete'))}</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;

  host.querySelector('#sub-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderListBody(container, ws);
    const next = host.querySelector('#sub-search');
    if (next) {
      next.focus();
      const len = next.value.length;
      next.setSelectionRange(len, len);
    }
  });
  host.querySelector('#sub-filter-class')?.addEventListener('change', (e) => {
    filterClassId = e.target.value;
    renderListBody(container, ws);
  });
  host.querySelector('#sub-filter-group')?.addEventListener('change', (e) => {
    filterGroupId = e.target.value;
    renderListBody(container, ws);
  });
  host.querySelector('#sub-filter-type')?.addEventListener('change', (e) => {
    filterType = e.target.value;
    renderListBody(container, ws);
  });

  host.querySelectorAll('[data-sub-move]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await reorderSubject(btn.getAttribute('data-id'), btn.getAttribute('data-sub-move'));
        await renderSubjectsModuleView(container, { reloadDb: true });
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  host.querySelectorAll('[data-sub-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await duplicateSubject(btn.getAttribute('data-sub-copy'));
        showToast(L(lang, 'বিষয়টি কপি করা হয়েছে।', 'Subject duplicated.'), 'success');
        await renderSubjectsModuleView(container, { reloadDb: true });
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });

  host.querySelectorAll('[data-sub-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = ws.subjects.find((s) => s.id === btn.getAttribute('data-sub-edit'));
      if (target) openSubjectModal(container, ws, target);
    });
  });

  host.querySelectorAll('[data-sub-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-sub-del');
      const target = ws.subjects.find((s) => s.id === id);
      if (!target) return;
      const ok = await confirmDialog({
        title: L(lang, 'বিষয়টি মুছে ফেলবেন?', 'Delete Subject?'),
        message: L(
          lang,
          `“${displayEntityName(target, lang)}” তালিকা থেকে মুছে ফেলা হবে। কোনো পরীক্ষা বা নম্বর এন্ট্রিতে যুক্ত থাকলে এটি মুছে ফেলা যাবে না।`,
          `"${displayEntityName(target, lang)}" will be removed if not linked to any exam or marks.`,
        ),
        confirmLabel: L(lang, 'মুছে ফেলুন', 'Delete'),
        cancelLabel: L(lang, 'বাতিল', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteSubject(id);
        showToast(L(lang, 'বিষয়টি মুছে ফেলা হয়েছে।', 'Subject deleted.'), 'success');
        await renderSubjectsModuleView(container, { reloadDb: true });
      } catch (err) {
        showToast(getErrText(err, lang), 'danger');
      }
    });
  });
}

export async function renderSubjectsModuleView(container, { reloadDb = true } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;

  if (reloadDb || !cachedWs) {
    cachedWs = await loadSubjectsWorkspace();
  }
  const ws = cachedWs;
  const stats = computeSubjectStats(ws.subjects);

  container.innerHTML = `
    <div class="stack-md">
      <div class="page-header">
        <div class="page-header-text">
          <h1 class="page-title">${escapeHtml(L(lang, 'বিষয় সমূহ', 'Subjects Catalog'))}</h1>
          <p class="page-subtitle">${escapeHtml(L(lang, 'আবশ্যিক, বিভাগভিত্তিক ও ঐচ্ছিক (৪র্থ) বিষয়, বিষয় কোড, লিখিত/MCQ/ব্যবহারিক মানবণ্টন এবং হিফজ মেধাক্রম নিয়ম নির্ধারণ করুন।', 'Manage compulsory, group-based, and optional (4th) subjects, codes, mark splits, and Hifz merit rules.'))}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline" id="sub-preset-btn">
            ${icon('layers', 'icon-sm')}
            ${escapeHtml(L(lang, 'দ্রুত টেমপ্লেট', 'Presets'))}
          </button>
          <button type="button" class="btn btn-primary" id="sub-add-btn">
            + ${escapeHtml(L(lang, 'নতুন বিষয়', 'Add Subject'))}
          </button>
        </div>
      </div>

      ${renderKpiStrip(stats, lang, numFmt)}
      <div id="sub-list-host"></div>
    </div>
  `;

  container.querySelector('#sub-preset-btn')?.addEventListener('click', () => openPresetModal(container, ws));
  container.querySelector('#sub-add-btn')?.addEventListener('click', () => openSubjectModal(container, ws, null));
  renderListBody(container, ws);
}
