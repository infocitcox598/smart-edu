/**
 * Smart Edu — Settings Module UI
 * Preferences persist locally; database info queries all 18 IndexedDB object stores live.
 */

import { db } from '../../core/database.js';
import { APP_NAME, APP_TAGLINE, APP_VERSION, APP_BUILD_PHASE, DB_NAME, DB_VERSION } from '../../core/db-schema.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';
import { escapeHtml } from '../../core/security.js';
import { t, getInstitutionDisplayName } from '../../core/i18n.js';
import { icon, formatNumber, showToast, openModal } from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState, updatePreference } from '../../state.js';

export async function renderSettingsModule(container) {
  const state = getState();
  const { prefs, institution } = state;
  const lang = prefs.language;
  const numFmt = prefs.numberFormat;
  const counts = await db.getStoreCounts();
  const storeEntries = Object.entries(counts);
  const totalRecords = storeEntries.reduce((sum, [, n]) => sum + n, 0);

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(t('settingsTitle', lang))}</h1>
        <p class="page-subtitle">${escapeHtml(t('settingsSubtitle', lang))}</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-outline" data-nav="institution">
          ${icon('building', 'icon-sm')}
          ${escapeHtml(t('navInstitution', lang))}
        </button>
        <button type="button" class="btn btn-outline" data-nav="backup">
          ${icon('database', 'icon-sm')}
          ${escapeHtml(t('navBackup', lang))}
        </button>
      </div>
    </div>

    <button type="button" class="settings-action-card" data-nav="merit-ranking" id="open-merit-rank-settings">
      <span class="settings-action-icon" aria-hidden="true">🏆</span>
      <span class="settings-action-copy">
        <span class="settings-action-title">মেধাক্রম সেটিংস</span>
        <span class="settings-action-desc">মেধাক্রম নির্ধারণ ও অগ্রাধিকারের নিয়ম পরিবর্তন করুন।</span>
      </span>
      <span class="settings-action-arrow" aria-hidden="true">${icon('arrowRight', 'icon-sm')}</span>
    </button>

    <div class="grid-2" style="margin-bottom: 20px;">
      <section class="card stack-md">
        <div>
          <h2 class="card-title">${escapeHtml(t('prefAppearanceTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('prefAppearanceDesc', lang))}</p>
        </div>

        <div class="form-field">
          <span class="form-label">${escapeHtml(t('settingLanguage', lang))}</span>
          <div class="segmented" role="group">
            <button type="button" class="segmented-btn ${prefs.language === 'en' ? 'is-active' : ''}" data-pref="language" data-val="en">English</button>
            <button type="button" class="segmented-btn ${prefs.language === 'bn' ? 'is-active' : ''}" data-pref="language" data-val="bn">বাংলা</button>
          </div>
        </div>

        <div class="form-field">
          <span class="form-label">${escapeHtml(t('settingTheme', lang))}</span>
          <div class="segmented" role="group">
            <button type="button" class="segmented-btn ${prefs.theme === 'light' ? 'is-active' : ''}" data-pref="theme" data-val="light">
              ${icon('sun', 'icon-sm')} ${escapeHtml(t('lightMode', lang))}
            </button>
            <button type="button" class="segmented-btn ${prefs.theme === 'dark' ? 'is-active' : ''}" data-pref="theme" data-val="dark">
              ${icon('moon', 'icon-sm')} ${escapeHtml(t('darkMode', lang))}
            </button>
          </div>
        </div>

        <div class="form-field">
          <label class="form-label" for="pref-date-format">${escapeHtml(t('settingDateFormat', lang))}</label>
          <select id="pref-date-format" class="form-select" data-pref-select="dateFormat">
            <option value="DD/MM/YYYY" ${prefs.dateFormat === 'DD/MM/YYYY' ? 'selected' : ''}>DD/MM/YYYY (24/12/2026)</option>
            <option value="YYYY-MM-DD" ${prefs.dateFormat === 'YYYY-MM-DD' ? 'selected' : ''}>YYYY-MM-DD (2026-12-24)</option>
            <option value="MMM DD, YYYY" ${prefs.dateFormat === 'MMM DD, YYYY' ? 'selected' : ''}>MMM DD, YYYY (Dec 24, 2026)</option>
          </select>
        </div>

        <div class="form-field">
          <label class="form-label" for="pref-num-format">${escapeHtml(t('settingNumberFormat', lang))}</label>
          <select id="pref-num-format" class="form-select" data-pref-select="numberFormat">
            <option value="en" ${prefs.numberFormat === 'en' ? 'selected' : ''}>${escapeHtml(t('numEnglish', lang))}</option>
            <option value="bn" ${prefs.numberFormat === 'bn' ? 'selected' : ''}>${escapeHtml(t('numBengali', lang))}</option>
          </select>
        </div>

        <div class="form-field">
          <label class="form-label" for="pref-inst-display">${escapeHtml(t('settingInstDisplay', lang))}</label>
          <select id="pref-inst-display" class="form-select" data-pref-select="instDisplay">
            <option value="auto" ${prefs.instDisplay === 'auto' ? 'selected' : ''}>${escapeHtml(t('displayBoth', lang))}</option>
            <option value="bn" ${prefs.instDisplay === 'bn' ? 'selected' : ''}>${escapeHtml(t('displayBn', lang))}</option>
            <option value="en" ${prefs.instDisplay === 'en' ? 'selected' : ''}>${escapeHtml(t('displayEn', lang))}</option>
          </select>
        </div>

        <div class="form-field">
          <label class="form-label" for="pref-no-mark-label">${escapeHtml(lang === 'bn' ? 'নম্বর এন্ট্রিতে “No” দিলে কী দেখাবে' : 'Display Label for “No” Mark')}</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <input
              type="text"
              id="pref-no-mark-label"
              class="form-input"
              maxlength="24"
              value="${escapeHtml(prefs.noMarkLabel || '')}"
              placeholder="${escapeHtml(lang === 'bn' ? 'যেমন: নাই, বাদ, প্রযোজ্য নয়, N/A, -' : 'e.g. N/A, Nil, Excused, -')}"
            />
            <button type="button" class="btn btn-primary btn-sm" id="pref-no-mark-save" style="white-space:nowrap;flex-shrink:0;">
              ${icon('check', 'icon-sm')}
              ${escapeHtml(lang === 'bn' ? 'সংরক্ষণ' : 'Save')}
            </button>
          </div>
          <p class="form-hint" style="margin:4px 0 0;font-size:0.78rem;color:var(--text-muted);line-height:1.45;">
            ${escapeHtml(lang === 'bn'
              ? 'কোনো বিষয়ের ঘরে No লিখলে এখানে যা লিখবেন সেটি ফলাফল ও মার্কশিটে দেখাবে এবং সেই বিষয়টি বাদ দিয়ে বাকি বিষয়গুলোর ফলাফল হবে। Ab লিখলে অনু. দেখাবে।'
              : 'When “No” is entered for a subject, this label appears on results & marksheets and the subject is excluded from GPA/totals. “Ab” displays as Absent.')}
          </p>
        </div>
      </section>

      <div class="stack-md">
        <section class="card stack-md">
          <div>
            <h2 class="card-title">${escapeHtml(t('pwaCardTitle', lang))}</h2>
            <p class="card-desc">${escapeHtml(t('pwaCardDesc', lang))}</p>
          </div>

          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('pwaStatusLabel', lang))}</span>
              <span class="kv-value">${escapeHtml(state.swCached ? t('pwaCached', lang) : t('pwaPending', lang))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('softwareVersionLabel', lang))}</span>
              <span class="kv-value font-mono">v${escapeHtml(APP_VERSION)} · ${escapeHtml(APP_BUILD_PHASE)}</span>
            </div>
          </div>

          <div class="row-wrap">
            ${!state.isInstalled && state.pwaDeferredPrompt ? `
              <button type="button" class="btn btn-primary btn-sm" id="settings-install-btn">
                ${icon('smartphone', 'icon-sm')}
                ${escapeHtml(t('installApp', lang))}
              </button>
            ` : ''}
            ${!state.isInstalled && !state.pwaDeferredPrompt && state.isIOS ? `
              <button type="button" class="btn btn-outline btn-sm" id="settings-ios-btn">
                ${icon('smartphone', 'icon-sm')}
                ${escapeHtml(t('installIOS', lang))}
              </button>
            ` : ''}
            <button type="button" class="btn btn-outline btn-sm" id="settings-check-update">
              ${icon('refresh', 'icon-sm')}
              ${escapeHtml(t('checkUpdateBtn', lang))}
            </button>
          </div>
        </section>

        <section class="card stack-sm">
          <h2 class="card-title">${escapeHtml(t('aboutTitle', lang))}</h2>
          <p style="font-size: 0.875rem; color: var(--text-muted); line-height: 1.65;">
            ${escapeHtml(t('aboutDesc', lang))}
          </p>
          <div class="kv-list" style="margin-top: 8px;">
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('appName', lang))}</span>
              <span class="kv-value">${escapeHtml(APP_NAME)} · ${escapeHtml(APP_TAGLINE)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('navInstitution', lang))}</span>
              <span class="kv-value">${escapeHtml(getInstitutionDisplayName(institution, lang, prefs.instDisplay))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('allDataLocal', lang))}</span>
              <span class="kv-value">IndexedDB</span>
            </div>
          </div>
        </section>
      </div>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t('dbInfoTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('dbInfoDesc', lang))}</p>
        </div>
        <div class="meta-line">
          <span class="font-mono">${escapeHtml(DB_NAME)} v${escapeHtml(String(DB_VERSION))}</span>
          <span class="meta-sep">·</span>
          <span class="tabular-nums">${escapeHtml(formatNumber(totalRecords, numFmt))} ${escapeHtml(t('colRecords', lang))}</span>
        </div>
      </div>

      <div class="store-grid">
        ${storeEntries.map(([name, count]) => `
          <div class="store-item">
            <span class="store-name">${escapeHtml(name)}</span>
            <span class="store-count">${escapeHtml(formatNumber(count, numFmt))}</span>
          </div>
        `).join('')}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-nav')));
  });

  const handlePrefChange = async (key, value) => {
    updatePreference(key, value);
    await logActivity(ACTIVITY_TYPES.SETTINGS_CHANGED, `Changed setting "${key}" to "${value}".`, { key, value });
    showToast(t('settingsSavedToast', getState().prefs.language), 'success', 2000);
  };

  container.querySelectorAll('[data-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlePrefChange(btn.getAttribute('data-pref'), btn.getAttribute('data-val'));
    });
  });

  container.querySelectorAll('[data-pref-select]').forEach((select) => {
    select.addEventListener('change', () => {
      handlePrefChange(select.getAttribute('data-pref-select'), select.value);
    });
  });

  const noMarkInput = container.querySelector('#pref-no-mark-label');
  const saveNoMarkLabel = () => {
    const cleaned = String(noMarkInput?.value ?? '').trim().slice(0, 24);
    handlePrefChange('noMarkLabel', cleaned);
  };
  container.querySelector('#pref-no-mark-save')?.addEventListener('click', saveNoMarkLabel);
  noMarkInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveNoMarkLabel();
    }
  });

  container.querySelector('#settings-install-btn')?.addEventListener('click', async () => {
    const promptEvent = getState().pwaDeferredPrompt;
    if (!promptEvent) return;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      window.dispatchEvent(new CustomEvent('smartedu:installed'));
    }
  });

  container.querySelector('#settings-ios-btn')?.addEventListener('click', () => {
    openModal({
      title: t('iosInstallTitle', lang),
      bodyHtml: `<p>${escapeHtml(t('iosInstallBody', lang))}</p>`,
      actionsHtml: `<button type="button" class="btn btn-primary" data-modal-close>${escapeHtml(t('close', lang))}</button>`,
    });
  });

  container.querySelector('#settings-check-update')?.addEventListener('click', async () => {
    const reg = getState().swRegistration;
    if (!reg) {
      showToast(t('noUpdateFound', lang), 'info');
      return;
    }
    try {
      await reg.update();
      if (!reg.waiting && !getState().swUpdateReady) {
        showToast(t('noUpdateFound', lang), 'info');
      }
    } catch {
      showToast(t('noUpdateFound', lang), 'info');
    }
  });
}
