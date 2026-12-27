/**
 * Smart Edu — Grading Systems Manager Modal
 * Displays the built-in Standard GPA 5.00 Grading System and allows creating,
 * editing, and deleting custom per-exam grading systems in SmartEduDB.
 */

import { escapeHtml } from '../../core/security.js';
import { openModal, confirmDialog, showToast, formatNumber } from '../../core/utilities.js';
import { getState } from '../../state.js';
import {
  STANDARD_GRADING_ID,
  STANDARD_GRADING_SCALE,
  loadGradingSystems,
  saveGradingSystem,
  deleteGradingSystem,
} from './grading-service.js';

function L(lang, bn, en) {
  return lang === 'bn' ? bn : en;
}

function getErrText(err, lang) {
  if (lang === 'bn' && err?.messageBn) return err.messageBn;
  if (lang === 'en' && err?.messageEn) return err.messageEn;
  return err?.message || L(lang, 'সংরক্ষণ করা যায়নি।', 'Operation failed.');
}

function displayName(g, lang) {
  if (!g) return '—';
  return lang === 'bn' ? (g.nameBn || g.name) : (g.name || g.nameBn);
}

export async function openGradingManagerModal({ onChanged = null } = {}) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;

  let systems = await loadGradingSystems();
  let mode = 'list'; // 'list' | 'edit'
  let editingId = null;
  let draftNameBn = '';
  let draftNameEn = '';
  let draftIsDefault = false;
  let draftRows = [];
  let errorText = '';

  const startEdit = (item = null) => {
    mode = 'edit';
    editingId = item?.id || null;
    draftNameBn = item?.nameBn || '';
    draftNameEn = item?.name || '';
    draftIsDefault = Boolean(item?.isDefault);
    draftRows = item?.scale
      ? item.scale.map((r) => ({ grade: r.grade, min: r.min, max: r.max, gp: r.gp }))
      : STANDARD_GRADING_SCALE.map((r) => ({ grade: r.grade, min: r.min, max: r.max, gp: r.gp }));
    errorText = '';
  };

  const renderScalePreviewTable = (scale) => `
    <div class="table-wrap">
      <table class="data-table grading-compact-table">
        <thead>
          <tr>
            <th>${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
            <th class="col-num">${escapeHtml(L(lang, 'নম্বরের সীমা (%)', 'Range (%)'))}</th>
            <th class="col-num">${escapeHtml(L(lang, 'পয়েন্ট (GP)', 'Point'))}</th>
          </tr>
        </thead>
        <tbody>
          ${scale.map((r) => `
            <tr>
              <td><strong>${escapeHtml(r.grade)}</strong></td>
              <td class="col-num tabular-nums">${escapeHtml(formatNumber(r.min, numFmt))} – ${escapeHtml(formatNumber(r.max, numFmt))}</td>
              <td class="col-num tabular-nums"><strong>${escapeHtml(Number(r.gp).toFixed(2))}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  const renderContent = (root, close) => {
    const bodyEl = root.querySelector('.modal-body');
    const footerEl = root.querySelector('.modal-footer');
    if (!bodyEl || !footerEl) return;

    if (mode === 'list') {
      bodyEl.innerHTML = `
        <div class="stack-md">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
            <p style="font-size: 0.875rem; color: var(--text-muted); margin: 0;">
              ${escapeHtml(L(lang, 'প্রতিটি পরীক্ষায় আলাদা গ্রেডিং সিস্টেম নির্বাচন করা যায়। ডিফল্ট হিসেবে স্ট্যান্ডার্ড GPA 5.00 সংযুক্ত থাকে।', 'Each exam can use its own grading system. Standard GPA 5.00 is built-in and ready by default.'))}
            </p>
            <button type="button" class="btn btn-primary btn-sm" id="grd-new-btn">
              + ${escapeHtml(L(lang, 'নতুন কাস্টম গ্রেডিং', 'New Custom Scale'))}
            </button>
          </div>

          ${systems.map((sys) => {
            const isBuiltIn = sys.id === STANDARD_GRADING_ID || sys.isBuiltIn;
            return `
              <div class="grading-system-box">
                <div class="grading-system-head">
                  <div>
                    <div class="grading-system-title">
                      ${escapeHtml(displayName(sys, lang))}
                      ${isBuiltIn ? `<span class="acad-status-tag is-active" style="margin-left: 6px;">${escapeHtml(L(lang, 'স্ট্যান্ডার্ড', 'Standard'))}</span>` : ''}
                      ${sys.isDefault && !isBuiltIn ? `<span class="acad-status-tag" style="margin-left: 6px;">${escapeHtml(L(lang, 'ডিফল্ট', 'Default'))}</span>` : ''}
                    </div>
                    <div class="acad-subtext">${escapeHtml(L(lang, `সর্বোচ্চ পয়েন্ট: ${Number(sys.maxGpa || 5).toFixed(2)}`, `Max GPA: ${Number(sys.maxGpa || 5).toFixed(2)}`))}</div>
                  </div>
                  <div class="acad-row-actions">
                    <button type="button" class="btn btn-outline btn-sm" data-grd-copy="${escapeHtml(sys.id)}">
                      ${escapeHtml(L(lang, 'কপি করে কাস্টম', 'Duplicate'))}
                    </button>
                    ${!isBuiltIn ? `
                      <button type="button" class="btn btn-outline btn-sm" data-grd-edit="${escapeHtml(sys.id)}">${escapeHtml(L(lang, 'সম্পাদনা', 'Edit'))}</button>
                      <button type="button" class="btn btn-outline btn-sm is-danger-outline" data-grd-del="${escapeHtml(sys.id)}">${escapeHtml(L(lang, 'মুছুন', 'Delete'))}</button>
                    ` : ''}
                  </div>
                </div>
                ${renderScalePreviewTable(sys.scale || [])}
              </div>
            `;
          }).join('')}
        </div>
      `;

      footerEl.innerHTML = `<button type="button" class="btn btn-outline" data-modal-close>${escapeHtml(L(lang, 'বন্ধ করুন', 'Close'))}</button>`;
      footerEl.querySelector('[data-modal-close]')?.addEventListener('click', close);

      bodyEl.querySelector('#grd-new-btn')?.addEventListener('click', () => {
        startEdit(null);
        renderContent(root, close);
      });

      bodyEl.querySelectorAll('[data-grd-copy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = systems.find((s) => s.id === btn.getAttribute('data-grd-copy'));
          if (!item) return;
          startEdit({
            ...item,
            id: null,
            nameBn: `${item.nameBn || item.name} (কাস্টম)`,
            name: `${item.name || item.nameBn} (Custom)`,
            isDefault: false,
          });
          renderContent(root, close);
        });
      });

      bodyEl.querySelectorAll('[data-grd-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = systems.find((s) => s.id === btn.getAttribute('data-grd-edit'));
          if (!item) return;
          startEdit(item);
          renderContent(root, close);
        });
      });

      bodyEl.querySelectorAll('[data-grd-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-grd-del');
          const target = systems.find((s) => s.id === id);
          if (!target) return;
          const ok = await confirmDialog({
            title: L(lang, 'গ্রেডিং সিস্টেম মুছবেন?', 'Delete Grading System?'),
            message: L(
              lang,
              `“${displayName(target, lang)}” স্থায়ীভাবে মুছে ফেলা হবে। কোনো পরীক্ষায় যুক্ত থাকলে মুছে ফেলা যাবে না।`,
              `"${displayName(target, lang)}" will be permanently deleted if not linked to any exam.`,
            ),
            confirmLabel: L(lang, 'মুছে ফেলুন', 'Delete'),
            cancelLabel: L(lang, 'বাতিল', 'Cancel'),
            danger: true,
          });
          if (!ok) return;
          try {
            await deleteGradingSystem(id);
            systems = await loadGradingSystems();
            showToast(L(lang, 'গ্রেডিং সিস্টেম মুছে ফেলা হয়েছে।', 'Grading system deleted.'), 'success');
            if (typeof onChanged === 'function') await onChanged(systems);
            renderContent(root, close);
          } catch (err) {
            showToast(getErrText(err, lang), 'danger');
          }
        });
      });
      return;
    }

    // Edit / Create mode
    bodyEl.innerHTML = `
      <form id="grd-edit-form" class="stack-md">
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="grd-name-bn">${escapeHtml(L(lang, 'নাম (বাংলা)', 'Name (Bengali)'))} <span class="form-required">*</span></label>
            <input id="grd-name-bn" class="form-input" type="text" value="${escapeHtml(draftNameBn)}" placeholder="যেমন: মাদ্রাসা গ্রেডিং স্কেল" required />
          </div>
          <div class="form-field">
            <label class="form-label" for="grd-name-en">${escapeHtml(L(lang, 'নাম (ইংরেজি, ঐচ্ছিক)', 'Name (English, optional)'))}</label>
            <input id="grd-name-en" class="form-input" type="text" value="${escapeHtml(draftNameEn)}" placeholder="e.g. Custom Scale" />
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table grading-compact-table">
            <thead>
              <tr>
                <th>${escapeHtml(L(lang, 'গ্রেড', 'Grade'))}</th>
                <th>${escapeHtml(L(lang, 'সর্বনিম্ন %', 'Min %'))}</th>
                <th>${escapeHtml(L(lang, 'সর্বোচ্চ %', 'Max %'))}</th>
                <th>${escapeHtml(L(lang, 'পয়েন্ট', 'GP'))}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${draftRows.map((row, idx) => `
                <tr>
                  <td><input class="form-input grd-cell-input" data-grd-field="grade" data-idx="${idx}" value="${escapeHtml(row.grade)}" placeholder="A+" /></td>
                  <td><input class="form-input grd-cell-input" type="number" min="0" max="100" step="0.5" data-grd-field="min" data-idx="${idx}" value="${escapeHtml(String(row.min))}" /></td>
                  <td><input class="form-input grd-cell-input" type="number" min="0" max="100" step="0.5" data-grd-field="max" data-idx="${idx}" value="${escapeHtml(String(row.max))}" /></td>
                  <td><input class="form-input grd-cell-input" type="number" min="0" max="10" step="0.01" data-grd-field="gp" data-idx="${idx}" value="${escapeHtml(String(row.gp))}" /></td>
                  <td class="col-num">
                    <button type="button" class="btn btn-outline btn-icon btn-sm is-danger-outline" data-grd-rm="${idx}" ${draftRows.length <= 1 ? 'disabled' : ''}>✕</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="btn btn-outline btn-sm" id="grd-add-row">+ ${escapeHtml(L(lang, 'ধাপ যোগ করুন', 'Add Grade Row'))}</button>
          <label class="acad-check-row">
            <input type="checkbox" id="grd-default" ${draftIsDefault ? 'checked' : ''} />
            <span>${escapeHtml(L(lang, 'নতুন পরীক্ষায় ডিফল্ট হিসেবে রাখুন', 'Set as default for new exams'))}</span>
          </label>
        </div>

        ${errorText ? `<div class="form-error">${escapeHtml(errorText)}</div>` : ''}
      </form>
    `;

    footerEl.innerHTML = `
      <button type="button" class="btn btn-outline" id="grd-cancel-edit">${escapeHtml(L(lang, 'তালিকায় ফিরুন', 'Back'))}</button>
      <button type="submit" form="grd-edit-form" class="btn btn-primary">${escapeHtml(L(lang, 'সংরক্ষণ করুন', 'Save Scale'))}</button>
    `;

    const syncDraftInputs = () => {
      draftNameBn = bodyEl.querySelector('#grd-name-bn')?.value ?? draftNameBn;
      draftNameEn = bodyEl.querySelector('#grd-name-en')?.value ?? draftNameEn;
      draftIsDefault = Boolean(bodyEl.querySelector('#grd-default')?.checked);
      bodyEl.querySelectorAll('[data-grd-field]').forEach((el) => {
        const idx = Number(el.getAttribute('data-idx'));
        const field = el.getAttribute('data-grd-field');
        if (draftRows[idx]) draftRows[idx][field] = el.value;
      });
    };

    bodyEl.querySelector('#grd-add-row')?.addEventListener('click', () => {
      syncDraftInputs();
      draftRows.push({ grade: '', min: 0, max: 0, gp: 0 });
      errorText = '';
      renderContent(root, close);
    });

    bodyEl.querySelectorAll('[data-grd-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDraftInputs();
        const idx = Number(btn.getAttribute('data-grd-rm'));
        if (draftRows.length > 1) draftRows.splice(idx, 1);
        renderContent(root, close);
      });
    });

    footerEl.querySelector('#grd-cancel-edit')?.addEventListener('click', () => {
      mode = 'list';
      errorText = '';
      renderContent(root, close);
    });

    bodyEl.querySelector('#grd-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncDraftInputs();
      try {
        await saveGradingSystem({
          id: editingId,
          nameBn: draftNameBn,
          name: draftNameEn,
          scale: draftRows,
          isDefault: draftIsDefault,
        });
        systems = await loadGradingSystems();
        mode = 'list';
        errorText = '';
        showToast(L(lang, 'গ্রেডিং সিস্টেম সফলভাবে সংরক্ষণ হয়েছে।', 'Grading system saved.'), 'success');
        if (typeof onChanged === 'function') await onChanged(systems);
        renderContent(root, close);
      } catch (err) {
        errorText = getErrText(err, lang);
        renderContent(root, close);
      }
    });
  };

  openModal({
    title: L(lang, 'গ্রেডিং সিস্টেম ব্যবস্থাপনা', 'Grading Systems'),
    maxWidth: '720px',
    bodyHtml: '<div></div>',
    actionsHtml: '<div></div>',
    onMount: (root, close) => renderContent(root, close),
  });
}
