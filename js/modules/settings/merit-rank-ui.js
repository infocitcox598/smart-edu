/**
 * Smart Edu — Merit Ranking Configuration Screen (মেধাক্রম নির্ণয়)
 * Accessible strictly from the Settings page button (no extra sidebar item).
 * Persists partial updates to the institution record in local SmartEduDB.
 * All visible text, buttons, labels, messages, and errors are in Bengali.
 */

import { db } from '../../core/database.js';
import { escapeHtml } from '../../core/security.js';
import { icon, toBengaliDigits, showToast } from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState, setState } from '../../state.js';
import { updateInstitutionMeritSettings } from '../institution/institution-service.js';
import {
  normalizeMeritRankSettings,
  normalizeSubjectName,
  validateMeritRankSettings,
} from '../results/merit-rank-engine.js';

const BENGALI_ORDINALS = [
  '১ম', '২য়', '৩য়', '৪র্থ', '৫ম',
  '৬ষ্ঠ', '৭ম', '৮ম', '৯ম', '১০ম',
];

function getBengaliOrdinal(index) {
  if (index < BENGALI_ORDINALS.length) return BENGALI_ORDINALS[index];
  return `${toBengaliDigits(index + 1)}তম`;
}

function cloneTiebreaks(list) {
  return (Array.isArray(list) ? list : []).map((row) => ({
    type: row.type || 'average',
    subjects: Array.isArray(row.subjects) ? [...row.subjects] : [],
  }));
}

let draftState = null;
let loadedInstitutionKey = '';
let isSaving = false;
let feedbackState = null; // { type: 'success' | 'danger' | 'info', message: string } | null
let subjectSuggestions = [];

async function loadExistingSubjectNames() {
  try {
    const records = await db.getAll('subjects');
    const seen = new Set();
    const names = [];
    for (const item of records) {
      const candidate = String(item?.nameBn || item?.name || item?.nameEn || '').trim();
      if (!candidate) continue;
      const key = normalizeSubjectName(candidate);
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(candidate);
    }
    return names.sort((a, b) => a.localeCompare(b, 'bn'));
  } catch {
    return [];
  }
}

function initDraftFromInstitution(institution) {
  const normalized = normalizeMeritRankSettings(institution);
  draftState = {
    meritRankEnabled: normalized.meritRankEnabled,
    meritRankCustomEnabled: normalized.meritRankCustomEnabled,
    meritRankBasis: normalized.meritRankBasis,
    meritRankTiebreaks: cloneTiebreaks(normalized.meritRankTiebreaks),
    meritRankTieMode: normalized.meritRankTieMode,
  };
  loadedInstitutionKey = `${institution?.id || ''}|${institution?.updatedAt || ''}`;
  feedbackState = null;
}

function renderTiebreakRowsHtml(rows) {
  if (rows.length === 0) {
    return `
      <div class="merit-empty-row">
        এখনো কোনো অতিরিক্ত অগ্রাধিকার যোগ করা হয়নি। প্রয়োজনে নিচের বাটনে ক্লিক করে যোগ করুন।
      </div>
    `;
  }

  return rows.map((row, index) => {
    const isFirst = index === 0;
    const isLast = index === rows.length - 1;
    const isSubject = row.type === 'subject';
    const subjects = Array.isArray(row.subjects) ? row.subjects : [];
    const datalistId = `merit-subject-list-${index}`;

    return `
      <div class="merit-priority-row" data-row-index="${index}">
        <div class="merit-priority-main">
          <span class="merit-seq-badge" aria-label="ক্রম ${getBengaliOrdinal(index)}">${escapeHtml(getBengaliOrdinal(index))}</span>

          <select
            class="form-select merit-type-select"
            data-tie-type="${index}"
            aria-label="${escapeHtml(getBengaliOrdinal(index))} অগ্রাধিকারের ধরন"
          >
            <option value="average" ${row.type === 'average' ? 'selected' : ''}>গড় নম্বর</option>
            <option value="totalMarks" ${row.type === 'totalMarks' ? 'selected' : ''}>মোট নম্বর</option>
            <option value="subject" ${row.type === 'subject' ? 'selected' : ''}>বিষয়ের নাম</option>
          </select>

          <div class="merit-row-actions">
            <button
              type="button"
              class="btn btn-outline btn-icon btn-sm merit-icon-btn"
              data-tie-up="${index}"
              title="উপরে নিন"
              aria-label="উপরে নিন"
              ${isFirst ? 'disabled' : ''}
            >↑</button>
            <button
              type="button"
              class="btn btn-outline btn-icon btn-sm merit-icon-btn"
              data-tie-down="${index}"
              title="নিচে নিন"
              aria-label="নিচে নিন"
              ${isLast ? 'disabled' : ''}
            >↓</button>
            <button
              type="button"
              class="btn btn-outline btn-icon btn-sm merit-icon-btn is-danger"
              data-tie-del="${index}"
              title="মুছে ফেলুন"
              aria-label="মুছে ফেলুন"
            >🗑</button>
          </div>
        </div>

        ${isSubject ? `
          <div class="merit-subject-panel">
            <div class="merit-subject-adder">
              <input
                type="text"
                class="form-input"
                id="merit-subj-input-${index}"
                data-subject-input="${index}"
                placeholder="বিষয়ের নাম লিখুন (যেমন: বাংলা, ইংরেজি)"
                ${subjectSuggestions.length > 0 ? `list="${datalistId}"` : ''}
                autocomplete="off"
              />
              ${subjectSuggestions.length > 0 ? `
                <datalist id="${datalistId}">
                  ${subjectSuggestions.map((name) => `<option value="${escapeHtml(name)}"></option>`).join('')}
                </datalist>
              ` : ''}
              <button
                type="button"
                class="btn btn-secondary"
                data-add-subject="${index}"
              >যোগ করুন</button>
            </div>

            ${subjects.length > 0 ? `
              <div class="merit-chip-list" aria-label="নির্বাচিত বিষয়সমূহ">
                ${subjects.map((subject, sIdx) => `
                  <span class="merit-chip">
                    <span>${escapeHtml(subject)}</span>
                    <button
                      type="button"
                      class="merit-chip-remove"
                      data-remove-subject="${index}"
                      data-subject-index="${sIdx}"
                      aria-label="${escapeHtml(subject)} সরান"
                      title="সরান"
                    >✕</button>
                  </span>
                `).join('')}
              </div>
            ` : `
              <div class="form-hint">কমপক্ষে একটি বিষয়ের নাম লিখে “যোগ করুন” বাটনে ট্যাপ করুন। একাধিক বিষয় ক্রমানুসারে যোগ করা যাবে।</div>
            `}
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function renderScreen(container, institution) {
  const showSteps = draftState.meritRankCustomEnabled === true;

  container.innerHTML = `
    <div class="merit-config-page">
      <div class="page-header">
        <div class="page-header-text">
          <button type="button" class="btn btn-ghost btn-sm merit-back-link" id="merit-back-btn">
            ${icon('arrowLeft', 'icon-sm')}
            সেটিংসে ফিরে যান
          </button>
          <h1 class="page-title">মেধাক্রম নির্ণয়</h1>
          <p class="page-subtitle">
            ${escapeHtml(institution?.nameBn || institution?.nameEn || 'প্রতিষ্ঠান')}-এর জন্য মেধাক্রম নির্ধারণ ও অগ্রাধিকারের নিয়ম কনফিগার করুন।
          </p>
        </div>
      </div>

      ${draftState.meritRankEnabled === false ? `
        <div class="alert alert-warning" role="alert" style="margin-bottom: 18px;">
          <span class="alert-icon">${icon('alertTriangle', 'icon-sm')}</span>
          <div class="alert-body">
            <div class="alert-title">এই প্রতিষ্ঠানের জন্য মেধাক্রম বর্তমানে বন্ধ রাখা হয়েছে</div>
            <div>ফলাফল, ট্যাবুলেশন শিট ও প্রিন্টে মেধাক্রম লুকানো থাকবে। তবে আপনি চাইলে এখান থেকে নিয়মগুলো সংরক্ষণ করে রাখতে পারবেন।</div>
          </div>
        </div>
      ` : ''}

      <div class="card merit-switch-card">
        <div class="merit-switch-row">
          <div class="merit-switch-copy">
            <label class="merit-switch-title" for="merit-custom-toggle">নিজের প্রতিষ্ঠানের নিয়মে মেধাক্রম</label>
            <p class="merit-switch-desc">
              ${showSteps
                ? 'চালু আছে — নিচের তিনটি ধাপ অনুযায়ী মেধাক্রম হিসাব হবে।'
                : 'বন্ধ আছে — ডিফল্ট নিয়মে (জিপিএ → মোট নম্বর → রোল নম্বর) মেধাক্রম হিসাব হবে। পূর্বের সংরক্ষিত কাস্টম নিয়ম মুছে যাবে না।'}
            </p>
          </div>
          <label class="merit-switch" aria-label="নিজের প্রতিষ্ঠানের নিয়মে মেধাক্রম">
            <input
              type="checkbox"
              id="merit-custom-toggle"
              ${showSteps ? 'checked' : ''}
            />
            <span class="merit-switch-track"></span>
          </label>
        </div>
      </div>

      <form id="merit-config-form" class="stack-md" novalidate>
        ${showSteps ? `
          <section class="card merit-step-card">
            <div class="merit-step-head">
              <h2 class="merit-step-title">ধাপ ১: কিসের ভিত্তিতে মেধাক্রম হবে?</h2>
              <p class="card-desc">সর্বোচ্চ মানপ্রাপ্ত শিক্ষার্থী প্রথমে স্থান পাবেন। গড় নম্বর তুলনার আগে দুই দশমিক স্থান পর্যন্ত রাউন্ড করা হবে।</p>
            </div>
            <div class="form-field">
              <label class="form-label" for="merit-basis-select">প্রধান ভিত্তি নির্বাচন করুন</label>
              <select id="merit-basis-select" class="form-select merit-bordered-select">
                <option value="average" ${draftState.meritRankBasis === 'average' ? 'selected' : ''}>গড় নম্বর (শতকরা)</option>
                <option value="totalMarks" ${draftState.meritRankBasis === 'totalMarks' ? 'selected' : ''}>মোট নম্বর</option>
                <option value="gpa" ${draftState.meritRankBasis === 'gpa' ? 'selected' : ''}>জিপিএ</option>
              </select>
            </div>
          </section>

          <section class="card merit-step-card">
            <div class="merit-step-head">
              <h2 class="merit-step-title">ধাপ ২: সমান হলে কোন বিষয় আগে দেখা হবে?</h2>
              <p class="card-desc">একাধিক অগ্রাধিকার যোগ করে ক্রম পরিবর্তন করা যাবে। ফাঁকা রাখলে ডিফল্ট দ্বিতীয় ভিত্তি ব্যবহার হবে।</p>
            </div>

            <div class="merit-priority-list" id="merit-priority-list">
              ${renderTiebreakRowsHtml(draftState.meritRankTiebreaks)}
            </div>

            <div style="margin-top: 14px;">
              <button type="button" class="btn btn-outline" id="merit-add-priority-btn">
                + অগ্রাধিকার যোগ করুন
              </button>
            </div>
          </section>

          <section class="card merit-step-card">
            <div class="merit-step-head">
              <h2 class="merit-step-title">ধাপ ৩: সবকিছুতে সমান হলে?</h2>
              <p class="card-desc">উপরের সব নিয়ম মিলিয়েও দুই বা ততোধিক শিক্ষার্থীর ফলাফল সমান হলে কীভাবে ক্রম নির্ধারণ হবে তা বেছে নিন।</p>
            </div>
            <div class="form-field">
              <label class="form-label" for="merit-tie-mode-select">চূড়ান্ত সমান ফলাফলের নিয়ম</label>
              <select id="merit-tie-mode-select" class="form-select merit-bordered-select">
                <option value="same" ${draftState.meritRankTieMode === 'same' ? 'selected' : ''}>একই ক্রম দিন (যেমন: ২, ২, ৩)</option>
                <option value="roll" ${draftState.meritRankTieMode === 'roll' ? 'selected' : ''}>রোল নম্বর অনুযায়ী আলাদা ক্রম দিন</option>
              </select>
            </div>
          </section>
        ` : ''}

        ${feedbackState ? `
          <div class="alert alert-${feedbackState.type}" role="${feedbackState.type === 'danger' ? 'alert' : 'status'}" id="merit-feedback-alert">
            <span class="alert-icon">${icon(feedbackState.type === 'success' ? 'checkCircle' : 'xCircle', 'icon-sm')}</span>
            <div class="alert-body">${escapeHtml(feedbackState.message)}</div>
          </div>
        ` : ''}

        <div class="merit-save-bar">
          <button type="submit" class="btn btn-primary btn-lg" id="merit-save-btn" ${isSaving ? 'disabled' : ''}>
            ${isSaving ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
          </button>
        </div>
      </form>
    </div>
  `;

  bindEvents(container, institution);
}

function addSubjectToRow(container, institution, rowIndex) {
  const input = container.querySelector(`#merit-subj-input-${rowIndex}`);
  if (!input) return;

  const trimmed = String(input.value || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    feedbackState = { type: 'danger', message: 'অনুগ্রহ করে বিষয়ের নাম লিখুন।' };
    renderScreen(container, institution);
    container.querySelector(`#merit-subj-input-${rowIndex}`)?.focus();
    return;
  }

  const row = draftState.meritRankTiebreaks[rowIndex];
  if (!row) return;

  const exists = row.subjects.some(
    (s) => normalizeSubjectName(s) === normalizeSubjectName(trimmed),
  );
  if (exists) {
    feedbackState = { type: 'danger', message: `“${trimmed}” বিষয়টি ইতিমধ্যে যোগ করা হয়েছে।` };
    renderScreen(container, institution);
    container.querySelector(`#merit-subj-input-${rowIndex}`)?.focus();
    return;
  }

  row.subjects.push(trimmed);
  feedbackState = null;
  renderScreen(container, institution);
  const nextInput = container.querySelector(`#merit-subj-input-${rowIndex}`);
  if (nextInput) {
    nextInput.focus();
    nextInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function bindEvents(container, institution) {
  container.querySelector('#merit-back-btn')?.addEventListener('click', () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate('settings');
    }
  });

  // Mobile keyboard-safe scroll when focusing inputs
  container.querySelectorAll('input, select').forEach((el) => {
    el.addEventListener('focus', () => {
      setTimeout(() => {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 220);
    });
  });

  container.querySelector('#merit-custom-toggle')?.addEventListener('change', (e) => {
    draftState.meritRankCustomEnabled = Boolean(e.target.checked);
    feedbackState = null;
    renderScreen(container, institution);
  });

  container.querySelector('#merit-basis-select')?.addEventListener('change', (e) => {
    draftState.meritRankBasis = e.target.value;
    feedbackState = null;
  });

  container.querySelector('#merit-tie-mode-select')?.addEventListener('change', (e) => {
    draftState.meritRankTieMode = e.target.value;
    feedbackState = null;
  });

  container.querySelector('#merit-add-priority-btn')?.addEventListener('click', () => {
    draftState.meritRankTiebreaks.push({ type: 'average', subjects: [] });
    feedbackState = null;
    renderScreen(container, institution);
  });

  container.querySelectorAll('[data-tie-type]').forEach((select) => {
    select.addEventListener('change', () => {
      const idx = Number(select.getAttribute('data-tie-type'));
      const row = draftState.meritRankTiebreaks[idx];
      if (!row) return;
      const nextType = select.value;
      // Clear subject list when switching away from subject type
      if (row.type === 'subject' && nextType !== 'subject') {
        row.subjects = [];
      }
      row.type = nextType;
      feedbackState = null;
      renderScreen(container, institution);
    });
  });

  container.querySelectorAll('[data-tie-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-tie-up'));
      if (idx <= 0 || idx >= draftState.meritRankTiebreaks.length) return;
      const list = draftState.meritRankTiebreaks;
      [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
      feedbackState = null;
      renderScreen(container, institution);
    });
  });

  container.querySelectorAll('[data-tie-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-tie-down'));
      const list = draftState.meritRankTiebreaks;
      if (idx < 0 || idx >= list.length - 1) return;
      [list[idx], list[idx + 1]] = [list[idx + 1], list[idx]];
      feedbackState = null;
      renderScreen(container, institution);
    });
  });

  container.querySelectorAll('[data-tie-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-tie-del'));
      if (idx < 0 || idx >= draftState.meritRankTiebreaks.length) return;
      draftState.meritRankTiebreaks.splice(idx, 1);
      feedbackState = null;
      renderScreen(container, institution);
    });
  });

  container.querySelectorAll('[data-add-subject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-add-subject'));
      addSubjectToRow(container, institution, idx);
    });
  });

  container.querySelectorAll('[data-subject-input]').forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const idx = Number(input.getAttribute('data-subject-input'));
        addSubjectToRow(container, institution, idx);
      }
    });
  });

  container.querySelectorAll('[data-remove-subject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rowIdx = Number(btn.getAttribute('data-remove-subject'));
      const subIdx = Number(btn.getAttribute('data-subject-index'));
      const row = draftState.meritRankTiebreaks[rowIdx];
      if (!row || !Array.isArray(row.subjects)) return;
      row.subjects.splice(subIdx, 1);
      feedbackState = null;
      renderScreen(container, institution);
    });
  });

  container.querySelector('#merit-config-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSaving) return;

    const currentInstitution = getState().institution;
    if (!currentInstitution?.id) {
      feedbackState = { type: 'danger', message: 'প্রতিষ্ঠানের তথ্য পাওয়া যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' };
      renderScreen(container, institution);
      return;
    }

    const payload = draftState.meritRankCustomEnabled
      ? {
          meritRankCustomEnabled: true,
          meritRankBasis: draftState.meritRankBasis,
          meritRankTiebreaks: cloneTiebreaks(draftState.meritRankTiebreaks),
          meritRankTieMode: draftState.meritRankTieMode,
        }
      : {
          // True partial update: keep previously saved custom rules untouched
          meritRankCustomEnabled: false,
        };

    if (payload.meritRankCustomEnabled) {
      const check = validateMeritRankSettings(payload);
      if (!check.valid) {
        feedbackState = { type: 'danger', message: check.errors[0] };
        renderScreen(container, currentInstitution);
        return;
      }
    }

    isSaving = true;
    feedbackState = null;
    renderScreen(container, currentInstitution);

    try {
      const updated = await updateInstitutionMeritSettings(currentInstitution.id, payload);
      const normalizedUpdated = normalizeMeritRankSettings(updated);
      loadedInstitutionKey = `${updated.id}|${updated.updatedAt || ''}`;
      draftState = {
        meritRankEnabled: normalizedUpdated.meritRankEnabled,
        meritRankCustomEnabled: normalizedUpdated.meritRankCustomEnabled,
        meritRankBasis: normalizedUpdated.meritRankBasis,
        meritRankTiebreaks: cloneTiebreaks(normalizedUpdated.meritRankTiebreaks),
        meritRankTieMode: normalizedUpdated.meritRankTieMode,
      };
      // Update flags BEFORE setState so app.js re-renders the live container with the success alert
      isSaving = false;
      feedbackState = { type: 'success', message: 'মেধাক্রমের নিয়ম সফলভাবে সংরক্ষণ হয়েছে।' };
      setState({ institution: updated });
      showToast('মেধাক্রমের নিয়ম সফলভাবে সংরক্ষণ হয়েছে।', 'success');
      requestAnimationFrame(() => {
        document.getElementById('merit-feedback-alert')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    } catch (err) {
      console.error('Merit ranking settings save failed:', err);
      isSaving = false;
      feedbackState = {
        type: 'danger',
        message: 'মেধাক্রমের নিয়ম সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
      };
      renderScreen(container, currentInstitution);
    }
  });
}

export async function renderMeritRankSettingsModule(container) {
  const { institution } = getState();
  if (!institution) {
    container.innerHTML = `
      <div class="alert alert-danger" role="alert">
        <span class="alert-icon">${icon('xCircle', 'icon-sm')}</span>
        <div class="alert-body">প্রতিষ্ঠানের তথ্য পাওয়া যায়নি। প্রথমে প্রতিষ্ঠান প্রোফাইল সেটআপ করুন।</div>
      </div>
    `;
    return;
  }

  const nextKey = `${institution.id}|${institution.updatedAt || ''}`;
  if (!draftState || nextKey !== loadedInstitutionKey) {
    initDraftFromInstitution(institution);
  }

  subjectSuggestions = await loadExistingSubjectNames();
  renderScreen(container, institution);
}
